import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "../src/lib/contacts";
import { createDb, type Db } from "../src/lib/db";
import * as forms from "../src/lib/forms";
import * as pages from "../src/lib/site-pages";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

const NOW = new Date("2036-12-12T16:00:00Z");

let test: TestDb;
let db: Db;
let s: Seed;
let owner: Actor;
let rep: Actor;
let outsider: Actor;
let intruder: Actor;
let id: string;

beforeAll(async () => {
  test = await createTestDb();
  s = await seed(test);
  db = createDb(test.url);
  owner = { userId: s.owner, locationId: s.locationA };
  rep = { userId: s.rep, locationId: s.locationA };
  outsider = { userId: s.outsider, locationId: s.locationB };
  intruder = { userId: s.outsider, locationId: s.locationA };
});

afterAll(async () => {
  await db.end();
  await test.close();
});

const filled = {
  tagline: "Chicago's Finest Epoxy Guys",
  headline: "Garage floors that last",
  heroImage: "https://cdn.example.com/hero.webp",
  accent: "#7ED957",
  badges: ["5-year warranty", "", "Free estimate"],
  beforeAfter: [
    { before: "https://cdn.example.com/b1.webp", after: "https://cdn.example.com/a1.webp", label: "Gray flake garage" },
    { before: "", after: "", label: "" },
  ],
  prices: [
    { name: "Flake", price: "$6-8 / sq ft", note: "Most garages" },
    { name: "", price: "", note: "" },
  ],
  financing: "90 days same as cash, subject to credit approval",
  reviews: [{ text: "They did an excellent job in my basement.", name: "Timothy B." }, { text: "", name: "" }],
  googleReviews: true,
  pixelId: "1312515880866719",
};

describe("making a landing page", () => {
  it("starts from the template with its own quote form, opening jobs in the first stage", async () => {
    id = await pages.createPage(db, owner, " Garage ad page ");
    const page = (await pages.getPage(db, owner, id))!;
    expect(page).toMatchObject({ name: "Garage ad page", template: "quote", isActive: true });
    expect(page.slug).toMatch(/^[a-z0-9]{16}$/);
    expect(page.content.headline).toBe(pages.STARTER_CONTENT.headline);
    const form = (await forms.getForm(db, owner, page.formId!))!;
    expect(form).toMatchObject({ name: "Garage ad page (form)", tag: "landing page", stageId: s.stageNew });
    expect(form.questions.map((question) => question.label)).toEqual(pages.STARTER_QUESTIONS.map((question) => question.label));
  });

  it("saves the owner's words, photos, prices and reviews, dropping empty rows", async () => {
    await pages.updatePage(db, owner, id, { name: "Garage ad page", formId: (await pages.getPage(db, owner, id))!.formId!, content: filled });
    const { content } = (await pages.getPage(db, owner, id))!;
    expect(content).toMatchObject({
      tagline: "Chicago's Finest Epoxy Guys",
      accent: "#7ed957",
      badges: ["5-year warranty", "Free estimate"],
      beforeAfter: [{ label: "Gray flake garage" }],
      prices: [{ name: "Flake", price: "$6-8 / sq ft" }],
      reviews: [{ name: "Timothy B." }],
      pixelId: "1312515880866719",
    });
  });

  it("refuses unsafe photo links, half a before and after, bad colors and bad pixel ids", async () => {
    const save = (content: Partial<Record<keyof pages.PageContent, unknown>>) => pages.updatePage(db, owner, id, { name: "x", content });
    await expect(save({ heroImage: "javascript:alert(1)" })).rejects.toThrow(/https/);
    await expect(save({ heroImage: "http://cdn.example.com/a.jpg" })).rejects.toThrow(/https/);
    await expect(save({ logoImage: "https://user:pw@cdn.example.com/a.jpg" })).rejects.toThrow(/https/);
    await expect(save({ beforeAfter: [{ before: "https://cdn.example.com/b.jpg", after: "" }] })).rejects.toThrow(/both photos/);
    await expect(save({ accent: "red" })).rejects.toThrow(/color/);
    await expect(save({ pixelId: "123');alert(1)//" })).rejects.toThrow(/Pixel/);
    expect(pages.photoLink("/m/abcdefghijklmnopqrstuvwx")).toBe("/m/abcdefghijklmnopqrstuvwx");
  });

  it("lets only an admin of the business change pages, and only with its own forms", async () => {
    await expect(pages.createPage(db, rep, "Mine")).rejects.toThrow(/admin/);
    await expect(pages.updatePage(db, rep, id, { name: "x", content: {} })).rejects.toThrow(/admin/);
    await expect(pages.updatePage(db, intruder, id, { name: "x", content: {} })).rejects.toThrow();
    expect(await pages.getPage(db, outsider, id)).toBeNull();
    const theirs = await forms.createForm(db, outsider, "Their form");
    await expect(pages.updatePage(db, owner, id, { name: "Garage ad page", formId: theirs, content: filled })).rejects.toThrow(/form from the list/);
    expect((await pages.listPages(db, rep)).map((page) => page.name)).toEqual(["Garage ad page"]);
    expect(await pages.listPages(db, outsider)).toEqual([]);
  });
});

describe("the public page", () => {
  it("shows the page with its form, and nothing for a wrong link or a page that is off", async () => {
    const page = (await pages.getPage(db, owner, id))!;
    const shown = (await pages.getPublicPage(db, page.slug))!;
    expect(shown.form?.questions).toHaveLength(pages.STARTER_QUESTIONS.length);
    expect(shown.content.financing).toMatch(/same as cash/);
    expect(await pages.getPublicPage(db, "nope")).toBeNull();
    expect(await pages.getPublicPage(db, "aaaaaaaaaaaaaaaa")).toBeNull();
    await pages.updatePage(db, owner, id, { name: page.name, formId: page.formId!, isActive: false, content: filled });
    expect(await pages.getPublicPage(db, page.slug)).toBeNull();
    await pages.updatePage(db, owner, id, { name: page.name, formId: page.formId!, isActive: true, content: filled });
  });

  it("shows 5-star Google reviews with comments when the profile is connected", async () => {
    await test.admin.query(
      `insert into google_profiles (location_id, refresh_token, snapshot) values ($1, 'x', $2)`,
      [
        s.locationA,
        JSON.stringify({
          rating: 5,
          reviewCount: 12,
          reviews: [
            { stars: 5, comment: "By far the nicest and most professional contractors.", name: "Beresford Brown" },
            { stars: 4, comment: "Pretty good work overall, would hire.", name: "Someone Else" },
            { stars: 5, comment: "Great", name: "Too Short" },
          ],
        }),
      ],
    );
    const page = (await pages.getPage(db, owner, id))!;
    const shown = (await pages.getPublicPage(db, page.slug))!;
    expect(shown.google).toEqual({ rating: 5, count: 12, reviews: [{ text: "By far the nicest and most professional contractors.", name: "Beresford B." }] });
  });

  it("turns a lead into a contact and job, saying which page and ad it came from", async () => {
    const page = (await pages.getPage(db, owner, id))!;
    const shown = (await pages.getPublicPage(db, page.slug))!;
    const values: Record<string, string> = {
      firstName: "Dana",
      lastName: "Ruiz",
      phone: "(312) 555-0147",
      via: page.slug,
      utm_source: "facebook",
      utm_content: "FIN 2 Same garage",
    };
    const options = ["Garage", "2-car garage (about 450 sq ft)", "As soon as possible", "$2,500 to $3,500", "60608"];
    shown.form!.questions.forEach((question, index) => (values[question.key] = options[index]));
    const answer = await forms.submitForm(db, shown.form!.slug, values, { sender: "203.0.113.9", salt: "salt", now: NOW });
    expect(answer.ok).toBe(true);
    const contact = await test.admin.query("select id, source from contacts where phone = '+13125550147'");
    expect(contact.rows[0].source).toBe("Page: Garage ad page");
    const job = await test.admin.query("select pipeline_stage_id from opportunities where contact_id = $1", [contact.rows[0].id]);
    expect(job.rows[0].pipeline_stage_id).toBe(s.stageNew);
    const saved = await test.admin.query("select answers from form_submissions where contact_id = $1", [contact.rows[0].id]);
    expect(saved.rows[0].answers).toMatchObject({
      "What floor is it?": "Garage",
      "ZIP code": "60608",
      "Landing page": "Garage ad page",
      "Ad source": "facebook",
      Ad: "FIN 2 Same garage",
    });
  });

  it("removes the page but keeps its form and leads", async () => {
    const page = (await pages.getPage(db, owner, id))!;
    await expect(pages.deletePage(db, rep, id)).rejects.toThrow(/admin/);
    expect(await pages.getPage(db, owner, id)).not.toBeNull();
    await pages.deletePage(db, owner, id);
    expect(await pages.getPage(db, owner, id)).toBeNull();
    expect(await forms.getForm(db, owner, page.formId!)).not.toBeNull();
  });
});

describe("names on reviews", () => {
  it("shortens a last name to its first letter", () => {
    expect(pages.shortName("Beresford Brown")).toBe("Beresford B.");
    expect(pages.shortName("Manoj")).toBe("Manoj");
  });
});
