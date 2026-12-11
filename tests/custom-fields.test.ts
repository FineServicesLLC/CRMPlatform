import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createContact, type Actor } from "../src/lib/contacts";
import * as fields from "../src/lib/custom-fields";
import { createDb, type Db } from "../src/lib/db";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

let test: TestDb;
let db: Db;
let s: Seed;
let owner: Actor;
let rep: Actor;
let outsider: Actor;
let intruder: Actor;
let contact: string;

beforeAll(async () => {
  test = await createTestDb();
  s = await seed(test);
  db = createDb(test.url);
  owner = { userId: s.owner, locationId: s.locationA };
  rep = { userId: s.rep, locationId: s.locationA };
  outsider = { userId: s.outsider, locationId: s.locationB };
  intruder = { userId: s.outsider, locationId: s.locationA };
  contact = await createContact(db, owner, { firstName: "Ada" });
});

afterAll(async () => {
  await db.end();
  await test.close();
});

describe("custom field definitions", () => {
  it("builds the merge key from the name, the way the reference system does", () => {
    expect(fields.fieldKey("contact", "Budget Range")).toBe("contact.budget_range");
    expect(fields.fieldKey("contact", "Garage / Space Size")).toBe("contact.garage_space_size");
    expect(fields.fieldKey("opportunity", " What Service? ")).toBe("opportunity.what_service");
  });

  it("lets an admin add fields, grouped in folders", async () => {
    await fields.createField(db, owner, {
      name: "Budget Range",
      type: "RADIO",
      object: "contact",
      folderName: "Additional Info",
      options: ["Under $2K", "$2K - $5K", " $5K+ ", "$5K+"],
    });
    await fields.createField(db, owner, { name: "Project Timeline", type: "TEXT", object: "contact", folderName: "Additional Info" });
    await fields.createField(db, owner, { name: "Square Feet", type: "NUMERICAL", object: "contact" });
    await fields.createField(db, owner, { name: "Deal Notes", type: "LARGE_TEXT", object: "opportunity" });

    const contactFields = await fields.listFields(db, owner, "contact");
    expect(contactFields.map((f) => [f.name, f.folderName, f.key])).toEqual([
      ["Square Feet", null, "contact.square_feet"],
      ["Budget Range", "Additional Info", "contact.budget_range"],
      ["Project Timeline", "Additional Info", "contact.project_timeline"],
    ]);
    expect(contactFields[1].options).toEqual(["Under $2K", "$2K - $5K", "$5K+"]);
    expect(await fields.listFields(db, owner)).toHaveLength(4);
    const folders = await test.admin.query("select count(*)::int as n from custom_fields where is_folder");
    expect(folders.rows[0].n).toBe(1);
  });

  it("explains what is wrong with a bad definition", async () => {
    const base = { name: "X", type: "TEXT", object: "contact" };
    await expect(fields.createField(db, owner, { ...base, name: " " })).rejects.toThrow(/name/);
    await expect(fields.createField(db, owner, { ...base, type: "NOPE" })).rejects.toThrow(/type/);
    await expect(fields.createField(db, owner, { ...base, object: "invoice" })).rejects.toThrow(/belongs to/);
    await expect(fields.createField(db, owner, { ...base, type: "RADIO" })).rejects.toThrow(/option/);
    await expect(fields.createField(db, owner, { ...base, name: "budget  range" })).rejects.toThrow(/already exists/);
    await expect(fields.createField(db, owner, { ...base, name: "???" })).rejects.toThrow(/letters or numbers/);
  });

  it("stops everyone but an admin of that business from adding or deleting fields", async () => {
    const [budget] = (await fields.listFields(db, owner, "contact")).filter((f) => f.name === "Budget Range");
    for (const actor of [rep, intruder]) {
      await expect(fields.createField(db, actor, { name: "Sneaky", type: "TEXT", object: "contact" })).rejects.toThrow(
        /Only an admin/,
      );
    }
    for (const actor of [rep, outsider, intruder]) await fields.deleteField(db, actor, budget.id);
    expect((await fields.listFields(db, owner, "contact")).map((f) => f.name)).toContain("Budget Range");
    expect((await fields.listFields(db, owner)).map((f) => f.name)).not.toContain("Sneaky");
    expect(await fields.listFields(db, intruder)).toEqual([]);
  });
});

describe("renaming a custom field", () => {
  it("changes the name people see and keeps the key", async () => {
    const [feet] = (await fields.listFields(db, owner, "contact")).filter((f) => f.name === "Square Feet");
    await fields.renameField(db, owner, feet.id, " Area (sq ft) ");
    const renamed = (await fields.listFields(db, owner, "contact")).find((f) => f.id === feet.id)!;
    expect([renamed.name, renamed.key]).toEqual(["Area (sq ft)", "contact.square_feet"]);
    await expect(fields.renameField(db, owner, feet.id, "budget range")).rejects.toThrow(/already exists/);
    await expect(fields.renameField(db, owner, feet.id, " ")).rejects.toThrow(/name/);
    for (const actor of [rep, intruder]) {
      await expect(fields.renameField(db, actor, feet.id, "Mine")).rejects.toThrow(/Only an admin/);
    }
    await expect(fields.renameField(db, outsider, feet.id, "Mine")).rejects.toThrow(/not found/);
    await fields.renameField(db, owner, feet.id, "Square Feet");
  });
});

describe("custom field values", () => {
  const text = { name: "Field", options: [] as string[] };

  it("checks each kind of value", () => {
    expect(fields.cleanValue({ ...text, type: "TEXT" }, "  hello ")).toBe("hello");
    expect(fields.cleanValue({ ...text, type: "TEXT" }, "  ")).toBeNull();
    expect(fields.cleanValue({ ...text, type: "MONETORY" }, "$15,000.50")).toBe(15000.5);
    expect(fields.cleanValue({ ...text, type: "PHONE" }, "(312) 555-0100")).toBe("+13125550100");
    expect(fields.cleanValue({ ...text, type: "EMAIL" }, "A@B.co")).toBe("a@b.co");
    expect(fields.cleanValue({ ...text, type: "DATE" }, "2027-01-05")).toBe("2027-01-05");
    expect(fields.cleanValue({ ...text, type: "TEXTBOX_LIST" }, ["a", "", "a", "b"])).toEqual(["a", "b"]);
    expect(fields.cleanValue({ ...text, type: "TEXTBOX_LIST" }, "one\n two \n")).toEqual(["one", "two"]);
    const choice = { name: "Pick", options: ["Yes", "No"] };
    expect(fields.cleanValue({ ...choice, type: "CHECKBOX" }, ["Yes"])).toEqual(["Yes"]);
    expect(fields.cleanValue({ ...choice, type: "SINGLE_OPTIONS" }, "No")).toBe("No");

    expect(() => fields.cleanValue({ ...text, type: "NUMERICAL" }, "lots")).toThrow(/Field: enter a number/);
    expect(() => fields.cleanValue({ ...text, type: "PHONE" }, "555")).toThrow(/phone/);
    expect(() => fields.cleanValue({ ...text, type: "EMAIL" }, "nope")).toThrow(/email/);
    expect(() => fields.cleanValue({ ...text, type: "DATE" }, "next week")).toThrow(/date/);
    expect(() => fields.cleanValue({ ...choice, type: "RADIO" }, "Maybe")).toThrow(/not one of the choices/);
    expect(() => fields.cleanValue({ ...choice, type: "MULTIPLE_OPTIONS" }, ["Yes", "Maybe"])).toThrow(/Maybe/);
  });

  it("saves, changes and clears a contact's values", async () => {
    const all = await fields.listFields(db, owner, "contact");
    const id = (name: string) => all.find((f) => f.name === name)!.id;

    await fields.setContactValues(db, owner, contact, { [id("Budget Range")]: "$5K+", [id("Square Feet")]: "1,200" });
    expect(await fields.getContactValues(db, owner, contact)).toEqual({ [id("Budget Range")]: "$5K+", [id("Square Feet")]: 1200 });

    await fields.setContactValues(db, owner, contact, { [id("Budget Range")]: "", [id("Project Timeline")]: "ASAP" });
    expect(await fields.getContactValues(db, owner, contact)).toEqual({ [id("Square Feet")]: 1200, [id("Project Timeline")]: "ASAP" });
  });

  it("saves nothing when one value in the form is wrong", async () => {
    const all = await fields.listFields(db, owner, "contact");
    const id = (name: string) => all.find((f) => f.name === name)!.id;
    const before = await fields.getContactValues(db, owner, contact);
    await expect(
      fields.setContactValues(db, owner, contact, { [id("Project Timeline")]: "Later", [id("Square Feet")]: "big" }),
    ).rejects.toThrow(/Square Feet: enter a number/);
    expect(await fields.getContactValues(db, owner, contact)).toEqual(before);
  });

  it("ignores opportunity fields and made-up field ids on a contact", async () => {
    const dealNotes = (await fields.listFields(db, owner, "opportunity"))[0].id;
    const before = await fields.getContactValues(db, owner, contact);
    await fields.setContactValues(db, owner, contact, {
      [dealNotes]: "x",
      "00000000-0000-4000-8000-000000000000": "x",
      "not-an-id": "x",
    });
    expect(await fields.getContactValues(db, owner, contact)).toEqual(before);
  });

  it("keeps another business out of the values", async () => {
    const field = (await fields.listFields(db, owner, "contact"))[0].id;
    for (const actor of [outsider, intruder]) {
      expect(await fields.getContactValues(db, actor, contact)).toEqual({});
      await expect(fields.setContactValues(db, actor, contact, { [field]: "1" })).rejects.toThrow(/not found/);
    }
  });

  it("removes the values when an admin deletes the field", async () => {
    const field = (await fields.listFields(db, owner, "contact")).find((f) => f.name === "Square Feet")!;
    await fields.deleteField(db, owner, field.id);
    expect(Object.keys(await fields.getContactValues(db, owner, contact))).not.toContain(field.id);
  });
});
