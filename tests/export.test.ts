import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addTag, createContact, type Actor } from "../src/lib/contacts";
import { createField, listFields, setContactValues } from "../src/lib/custom-fields";
import { createDb, type Db } from "../src/lib/db";
import { exportContactsCsv, exportEverything, exportOpportunitiesCsv, toCsv } from "../src/lib/export";
import { parseCsv } from "../src/lib/import/csv";
import { createOpportunity } from "../src/lib/opportunities";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

let test: TestDb;
let db: Db;
let s: Seed;
let owner: Actor;

beforeAll(async () => {
  test = await createTestDb();
  s = await seed(test);
  db = createDb(test.url);
  owner = { userId: s.owner, locationId: s.locationA };
  const ada = await createContact(db, owner, { firstName: "Ada", lastName: 'O"Brien, Jr', email: "ada@example.test", phone: "3125550100" });
  await createContact(db, owner, { firstName: "=HYPERLINK(\"http://evil.test\")" });
  await addTag(db, owner, ada, "vip");
  await addTag(db, owner, ada, "garage");
  await createField(db, owner, { name: "Budget", type: "TEXT", object: "contact" });
  const [budget] = await listFields(db, owner, "contact");
  await setContactValues(db, owner, ada, { [budget.id]: "$5K+" });
  await createOpportunity(db, owner, { name: "Ada | Garage", contactId: ada, pipelineId: s.pipeline, stageId: s.stageQuoted, value: "7688" });
  await createContact(db, { userId: s.outsider, locationId: s.locationB }, { firstName: "Theirs", email: "secret@other.test" });
});

afterAll(async () => {
  await db.end();
  await test.close();
});

describe("writing spreadsheets", () => {
  it("quotes what needs quoting and reads back the same", () => {
    const rows = [["Name", "Note"], ['Ada "A" L.', "line one\nline two, with comma"], [null, undefined], [new Date("2026-12-02T14:42:00Z"), ["a", "b"]]];
    expect(parseCsv(toCsv(rows))).toEqual([
      { Name: 'Ada "A" L.', Note: "line one\nline two, with comma" },
      { Name: "2026-12-02T14:42:00.000Z", Note: "a, b" },
    ]);
  });

  it("defuses cells a spreadsheet would run as formulas, but leaves phone numbers alone", () => {
    const [row] = parseCsv(toCsv([["a", "b", "c", "d", "e"], ["=1+1", "@cmd", "+13125550100", "-5", "-2+3"]]));
    expect(row).toEqual({ a: "'=1+1", b: "'@cmd", c: "+13125550100", d: "-5", e: "'-2+3" });
  });
});

describe("one-click export", () => {
  it("gives an admin everything their business has, and nothing of anyone else's", async () => {
    const all = await exportEverything(db, owner);
    expect(all.business.name).toBe("Location A");
    expect(all.tables.contacts).toHaveLength(2);
    expect(all.tables.opportunities).toHaveLength(1);
    expect(all.tables.tags.map((tag) => tag.name).sort()).toEqual(["garage", "vip"]);
    expect(all.tables.events.length).toBeGreaterThan(3);
    expect(JSON.stringify(all)).not.toContain("secret@other.test");
    for (const [table, rows] of Object.entries(all.tables)) {
      if (table !== "users") expect(rows.every((row) => row.location_id === s.locationA)).toBe(true);
    }
    expect(all.tables.users.map((user) => user.email).sort()).toEqual(["owner@a.test", "rep@a.test"]);
  });

  it("covers every table that belongs to a business, including ones added later", async () => {
    const expected = await test.admin.query(
      `select c.table_name from information_schema.columns c
         join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
        where c.table_schema = 'public' and c.column_name = 'location_id' and t.table_type = 'BASE TABLE'`,
    );
    const all = await exportEverything(db, owner);
    // Kept out on purpose: they hold a connection's secret keys and its inbox
    // of raw notices. The leads themselves are exported as contacts and notes.
    // invoice_counters only remembers the last invoice number handed out, and
    // team_invites holds fingerprints of invite links. lead_alerts is only where
    // the owner's own new-lead alerts go, and push_devices is their phones.
    const withheld = ["facebook_apps", "facebook_connections", "facebook_leads", "message_services", "mailbox_connections", "ai_connections", "invoice_counters", "stripe_accounts", "google_profiles", "api_keys", "team_invites", "lead_alerts", "push_devices"];
    const names = expected.rows.map((row) => row.table_name as string).filter((name) => !withheld.includes(name));
    expect(Object.keys(all.tables).sort()).toEqual([...names, "users"].sort());
    expect(Object.keys(all.tables).length).toBeGreaterThanOrEqual(17);
  });

  it("never includes passwords or sign-in sessions", async () => {
    const text = JSON.stringify(await exportEverything(db, owner));
    expect(text).not.toMatch(/"password"|"token"/);
  });

  it("writes contacts as a spreadsheet with tags and custom fields as columns", async () => {
    const rows = parseCsv(await exportContactsCsv(db, owner));
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      "First name": "Ada",
      "Last name": 'O"Brien, Jr',
      Email: "ada@example.test",
      Phone: "+13125550100",
      Tags: "garage, vip",
      Budget: "$5K+",
      DND: "No",
    });
    expect(rows[1]["First name"]).toBe(`'=HYPERLINK("http://evil.test")`);
  });

  it("writes opportunities as a spreadsheet", async () => {
    const rows = parseCsv(await exportOpportunitiesCsv(db, owner));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ "Opportunity name": "Ada | Garage", Pipeline: "Sales", Stage: "Quoted", Status: "open", Value: "7688.00" });
  });

  it("refuses anyone who is not an admin of that business", async () => {
    for (const actor of [{ userId: s.rep, locationId: s.locationA }, { userId: s.outsider, locationId: s.locationA }]) {
      await expect(exportEverything(db, actor)).rejects.toThrow(/Only an admin/);
      await expect(exportContactsCsv(db, actor)).rejects.toThrow(/Only an admin/);
      await expect(exportOpportunitiesCsv(db, actor)).rejects.toThrow(/Only an admin/);
    }
  });
});
