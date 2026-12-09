import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as contacts from "../src/lib/contacts";
import type { Sender, Senders } from "../src/lib/conversations";
import { createDb, type Db } from "../src/lib/db";
import * as quotes from "../src/lib/quotes";
import * as wf from "../src/lib/workflows";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

// Tuesday Dec 8 2026, 10 AM in Chicago.
const NOW = new Date("2026-12-08T16:00:00Z");
// Far in the future on purpose: runs are enrolled at the real clock time and must already be due.
const RUN_NOW = new Date("2036-12-08T16:00:00Z");
const SECRET = "test-secret";
const from = (sender: string) => ({ sender, salt: "test-salt", secret: SECRET, now: NOW });

let test: TestDb;
let db: Db;
let s: Seed;
let owner: contacts.Actor;
let rep: contacts.Actor;
let outsider: contacts.Actor;
let slug: string;

const outbox: { to: string; body: string; subject: string | null }[] = [];
const fake = (provider: string, sentFrom: string): Sender => ({
  provider,
  from: sentFrom,
  send: async (message) => {
    outbox.push(message);
    return { id: `${provider}-${outbox.length}` };
  },
});
const senders: Senders = { SMS: fake("faketext", "+13125550999"), Email: fake("fakemail", "office@a.test") };

const settings = (change: Partial<quotes.QuotePageInput> = {}): quotes.QuotePageInput => ({
  isActive: true,
  headline: "See your price in 60 seconds",
  packages: quotes.STARTER_PACKAGES.map((pack) => ({ ...pack })),
  minimumJob: "1500",
  visitName: "Free concrete check",
  visitDays: ["1", "2", "3", "4", "5", "6"],
  firstStart: "09:00",
  lastStart: "16:00",
  visitMinutes: "60",
  noticeHours: "18",
  daysAhead: "14",
  terms: "The price is a range until we see your concrete.",
  tag: "Instant Quote",
  stageId: s.stageNew,
  ...change,
});

const booking = (change: Record<string, string> = {}) => ({
  room: "garage2",
  squareFeet: "480",
  package: "flake",
  start: "2026-12-09T15:00:00.000Z",
  firstName: "Rita",
  lastName: "Moreno",
  phone: "(312) 555-0142",
  email: "rita@example.com",
  address: "123 Oak St",
  city: "Naperville",
  zip: "60540",
  agree: "on",
  ...change,
});

beforeAll(async () => {
  test = await createTestDb();
  s = await seed(test);
  db = createDb(test.url);
  owner = { userId: s.owner, locationId: s.locationA };
  rep = { userId: s.rep, locationId: s.locationA };
  outsider = { userId: s.outsider, locationId: s.locationB };
});

afterAll(async () => {
  await db.end();
  await test.close();
});

describe("the price", () => {
  it("multiplies the size by each end of the range and rounds out to $50", () => {
    expect(quotes.priceFor(480, { low: 6, high: 8 })).toEqual({ low: 2850, high: 3850 });
    expect(quotes.priceFor(700, { low: 10, high: 18 })).toEqual({ low: 7000, high: 12600 });
  });

  it("never goes under the minimum job", () => {
    expect(quotes.priceFor(100, { low: 6, high: 8 }, 1500)).toEqual({ low: 1500, high: 1500 });
    expect(quotes.priceFor(220, { low: 6, high: 8 }, 1500)).toEqual({ low: 1500, high: 1800 });
  });
});

describe("setting up the page", () => {
  it("is not made by someone who is not an admin", async () => {
    expect(await quotes.getQuotePage(db, rep)).toBeNull();
  });

  it("starts switched off, with the starter price list", async () => {
    const page = (await quotes.getQuotePage(db, owner))!;
    slug = page.slug;
    expect(slug).toMatch(/^[a-z0-9]{16}$/);
    expect(page).toMatchObject({ isActive: false, visitName: "Free concrete check", minimumJob: 0, tag: "instant quote" });
    expect(page.packages.map((pack) => [pack.name, pack.low, pack.high])).toEqual([
      ["Flake", 6, 8],
      ["Solid color", 8, 12],
      ["Metallic", 10, 18],
    ]);
    expect((await quotes.getQuotePage(db, owner))!.slug).toBe(slug);
    expect(await quotes.getPublicQuote(db, slug, { now: NOW })).toBeNull();
  });

  it("checks what is saved", async () => {
    await expect(quotes.saveQuotePage(db, owner, settings({ packages: [] }))).rejects.toThrow(/at least one package/);
    await expect(quotes.saveQuotePage(db, owner, settings({ packages: [{ name: "Flake", low: "8", high: "6" }] }))).rejects.toThrow(/high price/);
    await expect(quotes.saveQuotePage(db, owner, settings({ packages: [{ name: "", low: "6", high: "8" }] }))).rejects.toThrow(/Name package 1/);
    await expect(quotes.saveQuotePage(db, owner, settings({ visitDays: [] }))).rejects.toThrow(/day/);
    await expect(quotes.saveQuotePage(db, owner, settings({ firstStart: "16:00", lastStart: "09:00" }))).rejects.toThrow(/before the earliest/);
    await expect(quotes.saveQuotePage(db, owner, settings({ stageId: s.stageNew.replace(/.$/, (last) => (last === "0" ? "1" : "0")) }))).rejects.toThrow(/stage/);
    await expect(quotes.saveQuotePage(db, rep, settings())).rejects.toThrow(/admin/);
  });

  it("saves and switches on, and another business cannot see it", async () => {
    await quotes.saveQuotePage(db, owner, settings());
    expect(await quotes.getQuotePage(db, owner)).toMatchObject({ isActive: true, minimumJob: 1500, tag: "instant quote" });
    expect(await quotes.getQuotePage(db, rep)).toMatchObject({ isActive: true });
    const theirs = (await quotes.getQuotePage(db, outsider))!;
    expect(theirs.slug).not.toBe(slug);
    expect(theirs.isActive).toBe(false);
  });
});

describe("the public page", () => {
  it("offers visit times on the chosen days and hours, after the notice", async () => {
    const quote = (await quotes.getPublicQuote(db, slug, { now: NOW }))!;
    expect(quote).toMatchObject({ businessName: "Location A", known: null, visitName: "Free concrete check" });
    // 18 hours of notice skips the rest of Tuesday; Wednesday starts at 9 AM Chicago time.
    expect(quote.slots[0]).toEqual({ start: "2026-12-09T15:00:00.000Z", day: "Wed, Dec 9", time: "9 AM" });
    expect(quote.slots.filter((slot) => slot.day === "Wed, Dec 9").map((slot) => slot.time)).toEqual([
      "9 AM", "10 AM", "11 AM", "12 PM", "1 PM", "2 PM", "3 PM", "4 PM",
    ]);
    expect(quote.slots.some((slot) => slot.day.startsWith("Sun"))).toBe(false);
  });

  it("shows nothing for a wrong link", async () => {
    expect(await quotes.getPublicQuote(db, "nope", { now: NOW })).toBeNull();
    expect(await quotes.getPublicQuote(db, "abcdefgh12345678", { now: NOW })).toBeNull();
  });
});

describe("booking", () => {
  let rita: string;

  it("refuses what doesn't add up", async () => {
    const cases: [Record<string, string>, RegExp][] = [
      [{ room: "attic" }, /room/],
      [{ squareFeet: "10" }, /square feet/],
      [{ package: "gold" }, /package/],
      [{ agree: "" }, /check the box/],
      [{ firstName: "" }, /name/],
      [{ phone: "" }, /phone/],
      [{ phone: "555" }, /10 digits/],
      [{ address: "" }, /address/],
      [{ start: "2026-12-09T15:30:00.000Z" }, /just taken/],
      [{ start: "2026-12-08T20:00:00.000Z" }, /just taken/],
    ];
    for (const [change, message] of cases) {
      const answer = await quotes.bookQuote(db, slug, booking(change), from("10.0.0.1"));
      expect(answer.ok, JSON.stringify(change)).toBe(false);
      if (!answer.ok) expect(answer.error).toMatch(message);
    }
  });

  it("books the visit and files everything with the lead", async () => {
    const answer = await quotes.bookQuote(db, slug, booking({ notes: "Some cracks by the door", textOk: "on" }), from("10.0.0.2"));
    expect(answer).toEqual({
      ok: true,
      when: "Wed, Dec 9 at 9 AM",
      visitName: "Free concrete check",
      packageName: "Flake",
      low: 2850,
      high: 3850,
      thanks: null,
    });
    const [found] = await contacts.listContacts(db, owner, { search: "Rita" }).then((page) => page.rows);
    rita = found.id;
    const appointment = await test.admin.query("select title, address, start_time, end_time, notes from appointments where contact_id = $1", [rita]);
    expect(appointment.rows[0]).toMatchObject({ title: "Free concrete check: Flake, 2-car garage", address: "123 Oak St, Naperville, 60540" });
    expect(appointment.rows[0].start_time.toISOString()).toBe("2026-12-09T15:00:00.000Z");
    expect(appointment.rows[0].end_time.toISOString()).toBe("2026-12-09T16:00:00.000Z");
    expect(appointment.rows[0].notes).toContain("Package: Flake ($2,850 to $3,850)");
    expect(appointment.rows[0].notes).toContain("Notes: Some cracks by the door");
    const deal = await test.admin.query("select pipeline_stage_id, monetary_value, source from opportunities where contact_id = $1", [rita]);
    expect(deal.rows).toEqual([{ pipeline_stage_id: s.stageNew, monetary_value: "2850.00", source: "Instant quote page" }]);
    const tags = await test.admin.query("select t.name from contact_tags ct join tags t on t.id = ct.tag_id where ct.contact_id = $1", [rita]);
    expect(tags.rows).toEqual([{ name: "instant quote" }]);
    const [request] = await quotes.listQuoteRequests(db, owner);
    expect(request).toMatchObject({ contactId: rita, room: "2-car garage", squareFeet: 480, packageName: "Flake", low: 2850, high: 3850 });
    expect(await quotes.listQuoteRequests(db, outsider)).toEqual([]);
  });

  it("stops offering a time once it is booked, and refuses it if someone tries again", async () => {
    const quote = (await quotes.getPublicQuote(db, slug, { now: NOW }))!;
    expect(quote.slots[0].time).toBe("10 AM");
    const answer = await quotes.bookQuote(db, slug, booking({ phone: "3125550177", email: "" }), from("10.0.0.3"));
    expect(answer).toMatchObject({ ok: false, slotsChanged: true });
  });

  it("ignores a robot", async () => {
    const answer = await quotes.bookQuote(db, slug, booking({ website: "spam.example", start: "2026-12-10T15:00:00.000Z" }), from("10.0.0.4"));
    expect(answer.ok).toBe(false);
    expect((await quotes.listQuoteRequests(db, owner)).length).toBe(1);
  });

  it("slows down one sender booking over and over", async () => {
    const results = [];
    for (let hour = 0; hour < 5; hour++) {
      const start = new Date(Date.UTC(2026, 11, 10, 15 + hour)).toISOString();
      results.push((await quotes.bookQuote(db, slug, booking({ start, phone: `31255501${50 + hour}`, email: "" }), from("10.9.9.9"))).ok);
    }
    expect(results).toEqual([true, true, true, true, false]);
  });

  it("matches a returning lead instead of making a second contact", async () => {
    const answer = await quotes.bookQuote(
      db,
      slug,
      booking({ start: "2026-12-11T15:00:00.000Z", firstName: "Rita", phone: "312-555-0142", package: "metallic" }),
      from("10.0.0.5"),
    );
    expect(answer.ok).toBe(true);
    const count = await test.admin.query("select count(*)::int as n from contacts where phone = '+13125550142'");
    expect(count.rows[0].n).toBe(1);
  });
});

describe("the personal link for an ad lead", () => {
  let donna: string;

  it("signs the contact so the link can't be made up", () => {
    const id = "6f1c2d3e-4b5a-4c6d-8e9f-0a1b2c3d4e5f";
    const token = quotes.contactToken(id, SECRET);
    expect(quotes.readToken(token, SECRET)).toBe(id);
    expect(quotes.readToken(token, "another-secret")).toBeNull();
    expect(quotes.readToken(`${id}.0000000000`, SECRET)).toBeNull();
    expect(quotes.readToken(undefined, SECRET)).toBeNull();
  });

  it("greets the lead by name and books without asking their details again", async () => {
    donna = await contacts.createContact(db, owner, { firstName: "Donna", phone: "3125550199" });
    const token = quotes.contactToken(donna, SECRET);
    const quote = (await quotes.getPublicQuote(db, slug, { token, secret: SECRET, now: NOW }))!;
    expect(quote.known).toEqual({ firstName: "Donna", hasAddress: false });
    const answer = await quotes.bookQuote(
      db,
      slug,
      booking({ token, firstName: "", lastName: "", phone: "", email: "", start: "2026-12-12T15:00:00.000Z", room: "basement", squareFeet: "900", package: "solid-color" }),
      from("10.0.0.6"),
    );
    expect(answer).toMatchObject({ ok: true, low: 7200, high: 10800 });
    const appointment = await test.admin.query("select title from appointments where contact_id = $1", [donna]);
    expect(appointment.rows).toEqual([{ title: "Free concrete check: Solid color, basement" }]);
    const saved = await test.admin.query("select address1, city from contacts where id = $1", [donna]);
    expect(saved.rows[0]).toEqual({ address1: "123 Oak St", city: "Naperville" });
  });

  it("does not trust a link for another business's contact", async () => {
    const theirs = await contacts.createContact(db, outsider, { firstName: "Zed", phone: "3125550111" });
    const quote = (await quotes.getPublicQuote(db, slug, { token: quotes.contactToken(theirs, SECRET), secret: SECRET, now: NOW }))!;
    expect(quote.known).toBeNull();
  });

  it("texts and emails a tagged ad lead their own link from the follow-up workflow", async () => {
    const id = await quotes.createFollowUpWorkflow(db, owner);
    await wf.setPublished(db, owner, id, true);
    const lead = await contacts.createContact(db, owner, { firstName: "Carl", phone: "3125550123", email: "carl@example.com" });
    await contacts.addTag(db, owner, lead, "Facebook lead");
    await wf.runDueWorkflows(db, { now: RUN_NOW, senders });
    const link = `/q/${slug}?c=${lead}.`;
    const text = outbox.find((message) => message.to === "+13125550123")!;
    expect(text.body).toMatch(/^Hi Carl, thanks for reaching out about your floor\./);
    expect(text.body).toContain(link);
    const email = outbox.find((message) => message.to === "carl@example.com")!;
    expect(email.subject).toBe("Your floor prices");
    expect(email.body).toContain(link);
  });

  it("skips sending the link while the page is off", async () => {
    await quotes.saveQuotePage(db, owner, settings({ isActive: false }));
    const before = outbox.length;
    const lead = await contacts.createContact(db, owner, { firstName: "Dee", phone: "3125550124" });
    await contacts.addTag(db, owner, lead, "facebook lead");
    await wf.runDueWorkflows(db, { now: RUN_NOW, senders });
    expect(outbox.length).toBe(before);
    const run = await test.admin.query("select log from workflow_runs where contact_id = $1", [lead]);
    expect(JSON.stringify(run.rows[0].log)).toContain("instant quote page is switched off");
  });
});
