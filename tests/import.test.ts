import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "../src/lib/db";
import { applyImport, readExport, reconcile, type ExportFiles } from "../src/lib/import/ghl-export";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

// Made-up people in the same layout as the real export.
const files: ExportFiles = {
  customFields: `﻿"Field name","Field type","Folder name","Key","Created (CST)"
"First name","Single line","Contact","{{ contact.first_name }}","Oct 1, 2026 09:00 AM"
"Budget Range","Radio select","Additional Info","{{ contact.budget_range }}","Oct 1, 2026 09:00 AM"
"Garage / Space Size","Radio select","Additional Info","{{ contact.space_type }}","Oct 1, 2026 09:00 AM"
"Rate Us","Radio select","General Info","{{ contact.rate_us }}","Oct 1, 2026 09:00 AM"
"Company Name","Single line","Company Info","{{ business.name }}","Oct 1, 2026 09:00 AM"
"Mystery","Hologram","Additional Info","{{ contact.mystery }}","Oct 1, 2026 09:00 AM"
`,
  tags: `"Tag name","Description","Category","Created (CST)","Updated (CST)"
"hot","—","No category","Oct 1, 2026 09:00 AM","Oct 1, 2026 09:00 AM"
"unused-tag","—","No category","Oct 1, 2026 09:00 AM","Oct 1, 2026 09:00 AM"
`,
  customValues: `"Name","Folder","Key","Value",""
"Service 1","Services","{{custom_values.service_1}}","",""
`,
  stages: `Pipeline,Stage order,Stage,Opportunities (all statuses),Total value
Test Pipeline,2,Quoted,1,"$7,688.00"
Test Pipeline,1,New Lead,1,$0.00
`,
  contacts: `"Contact ID","Contact name","Phone","Email","Created (CST)","Tags","DND","First name","Last name","Contact source","Contact type","Street address","Postal code","Country","Timezone","Budget Range","Garage / Space Size","Last note"
"idAda","AL | Ada Lovelace","(312) 555-0100","Ada@Example.test","Nov 14, 2026 | 11:14 AM","h... | +1","SMS...","Ada","Lovelace","Facebook","Lead","1 Main St","60601","United States","America/Chicago","$5,000+","Garage","Called, wants a quote"
"idGrace","GH | Grace Hopper","555","not-an-email","Jul 4, 2026 | 12:00 PM","—","S... | +5","Grace","Hopper","—","Lead","—","—","United States","—","Under $2,...","—","—"
"idMono","M | Mono","+44 20 7946 0958","—","Oct 11, 2026 | 03:25 AM","—","—","—","—","—","Lead","—","—","—","—","—","—","—"
"idAda","AL | Ada Again","","","","","","Ada","Again","","Lead","","","","","","",""
`,
  attribution: `Contact ID,Name,Tags (full),First attribution source,First attribution campaign,First attribution channel,All campaigns seen,Created by,Created on,Forms/surveys/quizzes linked
idAda,AL,hot ; Brand-New-Tag,Paid Social,Test Campaign,Facebook Lead Form,Test Campaign,Facebook form lead,"Nov 14 2026, 11:14 am (CST)",none
idGrace,GH,,,,,,INTEGRATION,"Jul 4 2026, 12:00 pm (CST)",none
idMono,M,hot,,,,,INTEGRATION,"Oct 11 2026, 3:25 am (CST)",none
`,
  details: `Export header
######################################################################
# Contact ID: idAda
######################################################################
Contact Details
DnD enabled by workflow for SMS
######################################################################
# Contact ID: idGrace
######################################################################
DnD enabled by customer for all channels
######################################################################
# Contact ID: idMono
######################################################################
Nothing here
`,
  opportunities: `"Contact ID","Opportunity name","Stage","Value","Status","Created on (CST)","Pipeline","Source","Last status change date (CST)","Last stage change date (CST)"
"idAda","Ada | Garage","Quoted","$7,688","open","Nov 14, 2026 | 11:20 AM","Test Pipeline","Facebook","Nov 15, 2026 | 09:00 AM","Nov 16, 2026 | 09:00 AM"
"idGrace","Grace | Basement","New Lead","$0","lost","Jul 4, 2026 | 12:05 PM","Test Pipeline","—","Jul 5, 2026 | 12:05 PM","Jul 4, 2026 | 12:05 PM"
"idGhost","Ghost deal","New Lead","$0","open","Jul 4, 2026 | 12:05 PM","Test Pipeline","—","",""
"idMono","Wrong stage","Nowhere","$0","open","Jul 4, 2026 | 12:05 PM","Test Pipeline","—","",""
"idMono","Wrong status","New Lead","$0","paused","Jul 4, 2026 | 12:05 PM","Test Pipeline","—","",""
`,
  tasks: `"Title","Description","Associated contact","Assignee","Due date (CST)"
"Call Ada","Day 2 call","AL ada lovelace","—","Nov 16, 2026 09:00 AM"
"Call nobody","—","ZZ zed zebra","—","Nov 16, 2026 09:00 AM"
"Loose task","—","—","—","—"
`,
};

let test: TestDb;
let db: Db;
let s: Seed;

beforeAll(async () => {
  test = await createTestDb();
  s = await seed(test);
  db = createDb(test.url);
});

afterAll(async () => {
  await db.end();
  await test.close();
});

describe("reading the export", () => {
  const plan = readExport(files);

  it("keeps real custom fields and sets aside built-in and unknown ones", () => {
    expect(plan.fields.map((f) => [f.object, f.key, f.type, f.folder])).toEqual([
      ["contact", "contact.budget_range", "RADIO", "Additional Info"],
      ["contact", "contact.space_type", "RADIO", "Additional Info"],
      ["contact", "contact.rate_us", "RADIO", "General Info"],
      ["business", "business.name", "TEXT", "Company Info"],
    ]);
    expect(plan.builtInFields).toEqual(["First name"]);
    expect(plan.warnings.join("\n")).toMatch(/"Mystery" has the unknown type "Hologram"/);
  });

  it("rebuilds choice lists from real answers and says when it cannot", () => {
    expect(plan.fields[0].options).toEqual(["$5,000+"]);
    expect(plan.fields[1].options).toEqual(["Garage"]);
    expect(plan.warnings.join("\n")).toMatch(/"Rate Us" is a choice field but its choices are not in the export/);
    expect(plan.warnings.join("\n")).toMatch(/Grace Hopper: "Budget Range" was cut short/);
  });

  it("reads contacts, tidying phones, emails, dates, tags and do not disturb", () => {
    const [ada, grace, mono] = plan.contacts;
    expect(plan.contacts).toHaveLength(3);
    expect(ada).toMatchObject({
      firstName: "Ada",
      email: "ada@example.test",
      phone: "+13125550100",
      type: "lead",
      tags: ["hot", "brand-new-tag"],
      dndChannels: ["SMS"],
      dnd: false,
      fields: { "contact.budget_range": "$5,000+", "contact.space_type": "Garage" },
      note: "Called, wants a quote",
      attribution: { source: "Paid Social", campaign: "Test Campaign", medium: "Facebook Lead Form" },
    });
    expect(ada.dateAdded?.toISOString()).toBe("2026-11-14T17:14:00.000Z");
    expect(grace).toMatchObject({ phone: null, email: null, dnd: true, attribution: null, fields: {} });
    expect(grace.dndChannels).toHaveLength(6);
    expect(grace.dateAdded?.toISOString()).toBe("2026-07-04T17:00:00.000Z");
    expect(mono).toMatchObject({ firstName: "Mono", lastName: null, phone: "+442079460958", dndChannels: [] });

    const warnings = plan.warnings.join("\n");
    expect(warnings).toMatch(/Grace Hopper: the phone number "555" could not be read/);
    expect(warnings).toMatch(/Grace Hopper: the email "not-an-email" does not look right/);
    expect(warnings).toMatch(/Contact idAda appears twice/);
    expect(plan.tags).toEqual(["brand-new-tag", "hot", "unused-tag"]);
  });

  it("orders stages and skips opportunities it cannot place, saying why", () => {
    expect(plan.pipeline).toEqual({ name: "Test Pipeline", stages: ["New Lead", "Quoted"] });
    expect(plan.opportunities.map((o) => [o.name, o.stage, o.status, o.value])).toEqual([
      ["Ada | Garage", "Quoted", "open", 7688],
      ["Grace | Basement", "New Lead", "lost", 0],
    ]);
    const warnings = plan.warnings.join("\n");
    expect(warnings).toMatch(/"Ghost deal" belongs to a contact that is not in the contacts file/);
    expect(warnings).toMatch(/"Wrong stage" is in the stage "Nowhere"/);
    expect(warnings).toMatch(/"Wrong status" has the unknown status "paused"/);
  });

  it("links tasks to contacts by name and flags the ones it cannot", () => {
    expect(plan.tasks.map((t) => [t.title, t.contactGhlId])).toEqual([
      ["Call Ada", "idAda"],
      ["Call nobody", null],
      ["Loose task", null],
    ]);
    expect(plan.warnings.join("\n")).toMatch(/Task "Call nobody": no contact is named "ZZ zed zebra"/);
    expect(plan.warnings.join("\n")).toMatch(/all are imported as open \(2 without a contact\)/);
  });

  it("names the files that are missing", () => {
    expect(readExport({ ...files, tasks: "", tags: undefined }).missingFiles).toEqual(["GHL_tasks_all_178.csv", "GHL_tags.csv"]);
    expect(plan.missingFiles).toEqual([]);
  });
});

describe("writing the import", () => {
  const plan = readExport(files);

  it("refuses anyone who is not an admin of that business, and a plan with files missing", async () => {
    await expect(applyImport(db, { userId: s.rep, locationId: s.locationA }, plan)).rejects.toThrow(/Only an admin/);
    await expect(applyImport(db, { userId: s.outsider, locationId: s.locationA }, plan)).rejects.toThrow(/Only an admin/);
    await expect(reconcile(db, { userId: s.outsider, locationId: s.locationA }, plan)).rejects.toThrow(/Only an admin/);
    await expect(
      applyImport(db, { userId: s.owner, locationId: s.locationA }, readExport({ ...files, tags: "" })),
    ).rejects.toThrow(/files are missing: GHL_tags.csv/);
    const none = await test.admin.query("select count(*)::int as n from contacts");
    expect(none.rows[0].n).toBe(0);
  });

  it("imports everything and every count matches, including the old board's stage totals", async () => {
    const actor = { userId: s.owner, locationId: s.locationA };
    const result = await applyImport(db, actor, plan);
    expect(result.created).toMatchObject({ contacts: 3, opportunities: 2, tasks: 3, tags: 3, notes: 1, "custom fields": 4, pipelines: 1, "pipeline stages": 2 });
    expect(result.updated).toEqual({});
    const checks = await reconcile(db, actor, plan);
    expect(checks.filter((check) => !check.ok)).toEqual([]);
    expect(checks.find((check) => check.what === 'Stage "Quoted" on the old board')).toMatchObject({ found: "1 worth $7,688.00", ok: true });
  });

  it("keeps original dates and stores each kind of detail where the screens read it", async () => {
    const ada = await test.admin.query(
      `select c.id, c.date_added, c.dnd, c.dnd_settings,
              (select array_agg(t.name::text order by t.name) from contact_tags ct join tags t on t.id = ct.tag_id where ct.contact_id = c.id) as tags,
              (select jsonb_object_agg(f.field_key, v.value) from contact_custom_field_values v join custom_fields f on f.id = v.custom_field_id where v.contact_id = c.id) as fields,
              (select session_source from contact_attributions a where a.contact_id = c.id and kind = 'first') as source
         from contacts c where ghl_id = 'idAda'`,
    );
    expect(ada.rows[0]).toMatchObject({
      dnd: false,
      dnd_settings: { SMS: { status: "active" } },
      tags: ["brand-new-tag", "hot"],
      fields: { "contact.budget_range": "$5,000+", "contact.space_type": "Garage" },
      source: "Paid Social",
    });
    expect(ada.rows[0].date_added.toISOString()).toBe("2026-11-14T17:14:00.000Z");

    const deal = await test.admin.query("select created_at, last_stage_change_at, last_status_change_at from opportunities where name = 'Ada | Garage'");
    expect(deal.rows[0].created_at.toISOString()).toBe("2026-11-14T17:20:00.000Z");
    expect(deal.rows[0].last_stage_change_at.toISOString()).toBe("2026-11-16T15:00:00.000Z");
    expect(deal.rows[0].last_status_change_at.toISOString()).toBe("2026-11-15T15:00:00.000Z");
  });

  it("marks every logged event as imported, with the real creation date", async () => {
    const events = await test.admin.query(
      "select type, payload ->> 'imported' as imported, occurred_at from events where location_id = $1",
      [s.locationA],
    );
    expect(events.rows.length).toBeGreaterThan(8);
    expect(events.rows.every((row) => row.imported === "true")).toBe(true);
    const created = events.rows.filter((row) => row.type === "ContactCreate").map((row) => row.occurred_at.toISOString()).sort();
    expect(created).toEqual(["2026-07-04T17:00:00.000Z", "2026-10-11T08:25:00.000Z", "2026-11-14T17:14:00.000Z"]);
  });

  it("shows an imported contact's history as just its real creation", async () => {
    const { listActivity } = await import("../src/lib/contacts");
    const ada = (await test.admin.query("select id from contacts where ghl_id = 'idAda'")).rows[0].id;
    const history = await listActivity(db, { userId: s.owner, locationId: s.locationA }, ada);
    expect(history.map((entry) => [entry.label, entry.at.toISOString()])).toEqual([
      ["Contact created", "2026-11-14T17:14:00.000Z"],
    ]);
  });

  it("changes nothing when run a second time, and keeps choices added by hand", async () => {
    const actor = { userId: s.owner, locationId: s.locationA };
    await test.admin.query(`update custom_fields set options = options || '["Added by hand"]'::jsonb where field_key = 'contact.budget_range'`);
    const before = await test.admin.query("select count(*)::int as n from events");
    const again = await applyImport(db, actor, plan);
    expect(again.created).toEqual({});
    expect(again.updated).toMatchObject({ contacts: 3, opportunities: 2, tasks: 3 });
    const counts = await test.admin.query(
      `select (select count(*) from contacts)::int as contacts, (select count(*) from opportunities)::int as opportunities,
              (select count(*) from tasks)::int as tasks, (select count(*) from notes)::int as notes,
              (select count(*) from contact_tags)::int as contact_tags, (select count(*) from pipeline_stages where location_id = $1)::int as stages`,
      [s.locationA],
    );
    expect(counts.rows[0]).toEqual({ contacts: 3, opportunities: 2, tasks: 3, notes: 1, contact_tags: 3, stages: 4 });
    const options = await test.admin.query("select options from custom_fields where field_key = 'contact.budget_range'");
    expect(options.rows[0].options).toEqual(["$5,000+", "Added by hand"]);
    const after = await test.admin.query("select count(*)::int as n from events");
    expect(after.rows[0].n).toBe(before.rows[0].n);
    expect((await reconcile(db, actor, plan)).filter((check) => !check.ok)).toEqual([]);
  });

  it("puts nothing in any other business", async () => {
    const other = await test.admin.query(
      `select (select count(*) from contacts where location_id = $1)::int + (select count(*) from tags where location_id = $1)::int
            + (select count(*) from custom_fields where location_id = $1)::int + (select count(*) from events where location_id = $1)::int as n`,
      [s.locationB],
    );
    expect(other.rows[0].n).toBe(0);
  });

  it("writes nothing at all when something fails part-way", async () => {
    const actor = { userId: s.outsider, locationId: s.locationB };
    const broken = readExport(files);
    broken.opportunities[1].stage = "A stage that is not there";
    await expect(applyImport(db, actor, broken)).rejects.toThrow();
    const left = await test.admin.query("select count(*)::int as n from contacts where location_id = $1", [s.locationB]);
    expect(left.rows[0].n).toBe(0);
  });
});
