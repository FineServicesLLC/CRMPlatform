import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "../src/lib/db";
import { exportEverything } from "../src/lib/export";
import {
  FacebookError,
  getConnection,
  listLeads,
  mapLead,
  processLead,
  readNotices,
  listFormsToTeach,
  refreshAnswers,
  retryPending,
  saveFormChoices,
  saveConnection,
  secretsForPages,
  signatureMatches,
  storeNotices,
  verifyToken,
  type Fetcher,
  type LeadDetails,
} from "../src/lib/facebook-leads";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

// Made up: the right shape for an app secret, and nothing more.
const SECRET = "ab".repeat(16);
const TOKEN = "page-token-for-tests";
const PAGE = "100200300400";

let testDb: TestDb;
let db: Db;
let ids: Seed;
let owner: { userId: string; locationId: string };

/** A stand-in for Meta: answers from a table of leads, and records every call. */
function meta(leads: Record<string, LeadDetails | { error: { code: number; message: string } }> = {}) {
  const calls: { url: string; method: string; auth: string }[] = [];
  const fetcher: Fetcher = async (url, init) => {
    calls.push({ url, method: init.method ?? "GET", auth: init.headers.Authorization });
    const path = new URL(url).pathname.split("/").slice(2).join("/");
    const answer = (status: number, body: unknown) => ({ ok: status < 400, status, json: async () => body });
    if (init.headers.Authorization !== `Bearer ${TOKEN}`) return answer(400, { error: { code: 190, message: "Bad token" } });
    if (path === `${PAGE}/subscribed_apps`) return answer(200, { success: true });
    if (path === PAGE) return answer(200, { id: PAGE, name: "Test Floors" });
    const lead = leads[path];
    if (!lead) return answer(404, { error: { code: 803, message: "Unknown lead" } });
    return "error" in lead ? answer(400, lead) : answer(200, lead);
  };
  return { fetcher, calls };
}

const notice = (leadgenId: string, pageId = PAGE) => ({
  object: "page",
  entry: [
    {
      id: pageId,
      time: 1796000000,
      changes: [
        { field: "leadgen", value: { leadgen_id: leadgenId, page_id: pageId, form_id: "555", ad_id: "777", created_time: 1796000000 } },
      ],
    },
  ],
});

beforeAll(async () => {
  testDb = await createTestDb();
  ids = await seed(testDb);
  db = createDb(testDb.url);
  owner = { userId: ids.owner, locationId: ids.locationA };
});

afterAll(async () => {
  await db.end();
  await testDb.close();
});

describe("webhook checks", () => {
  it("accepts only a body signed with the app secret", () => {
    const body = JSON.stringify(notice("1"));
    const good = `sha256=${createHmac("sha256", SECRET).update(body).digest("hex")}`;
    expect(signatureMatches(SECRET, body, good)).toBe(true);
    expect(signatureMatches(SECRET, body + " ", good)).toBe(false);
    expect(signatureMatches("f".repeat(32), body, good)).toBe(false);
    expect(signatureMatches(SECRET, body, null)).toBe(false);
    expect(signatureMatches(SECRET, body, "sha1=abc")).toBe(false);
  });

  it("makes a verify token that is stable and does not reveal the database address", () => {
    const token = verifyToken("postgres://a:secret@host/db");
    expect(token).toMatch(/^[0-9a-f]{40}$/);
    expect(verifyToken("postgres://a:secret@host/db")).toBe(token);
    expect(verifyToken("postgres://a:other@host/db")).not.toBe(token);
  });

  it("reads lead notices and ignores everything else", () => {
    expect(readNotices(notice("42"))).toEqual([
      { leadgenId: "42", pageId: PAGE, formId: "555", adId: "777", createdAt: new Date(1796000000 * 1000) },
    ]);
    expect(readNotices({ object: "user", entry: [] })).toEqual([]);
    expect(readNotices({ object: "page", entry: [{ id: PAGE, changes: [{ field: "feed", value: {} }] }] })).toEqual([]);
    expect(readNotices({ object: "page", entry: [{ changes: [{ field: "leadgen", value: { leadgen_id: "1; drop table" } }] }] })).toEqual([]);
    expect(readNotices(null)).toEqual([]);
  });
});

describe("reading a lead form", () => {
  it("fills contact fields and keeps the form's own questions as answers", () => {
    const lead = mapLead({
      id: "1",
      field_data: [
        { name: "full_name", values: ["Ada Lovelace King"] },
        { name: "email", values: ["Ada@Example.test"] },
        { name: "phone_number", values: ["(312) 555-0100"] },
        { name: "zip_code", values: ["60601"] },
        { name: "what_size_is_your_garage?", values: ["2 car"] },
        { name: "empty", values: [""] },
      ],
    });
    expect(lead).toMatchObject({
      firstName: "Ada",
      lastName: "Lovelace King",
      email: "ada@example.test",
      phone: "+13125550100",
      postalCode: "60601",
    });
    expect(lead.answers).toEqual([{ question: "What size is your garage?", answer: "2 car" }]);
  });

  it("turns choice keys into the words on the form when the questions are known", () => {
    const details: LeadDetails = {
      id: "1",
      field_data: [
        { name: "first_name", values: ["Chel"] },
        { name: "when_would_you_like_to_start?", values: ["o0"] },
        { name: "what_would_you_like_to_upgrade?", values: ["o1", "o2"] },
        { name: "anything_else?", values: ["o9 is my code"] },
      ],
    };
    const questions = [
      { key: "when_would_you_like_to_start?", label: "When would you like to start?", options: [{ key: "o0", value: "ASAP" }, { key: "o1", value: "Spring" }] },
      { key: "what_would_you_like_to_upgrade?", label: "What would you like to upgrade?", options: [{ key: "o1", value: "Garage" }, { key: "o2", value: "Basement" }] },
      { key: "anything_else?", label: "Anything else?" },
    ];
    expect(mapLead(details, questions).answers).toEqual([
      { question: "When would you like to start?", answer: "ASAP" },
      { question: "What would you like to upgrade?", answer: "Garage, Basement" },
      { question: "Anything else?", answer: "o9 is my code" },
    ]);
    // Without the questions the keys are kept rather than dropped.
    expect(mapLead(details).answers[0]).toEqual({ question: "When would you like to start?", answer: "o0" });
  });

  it("drops an email or phone that is not real instead of failing", () => {
    const lead = mapLead({ id: "1", field_data: [{ name: "email", values: ["nope"] }, { name: "phone_number", values: ["12"] }, { name: "first_name", values: ["Bo"] }] });
    expect(lead.email).toBeNull();
    expect(lead.phone).toBeNull();
    expect(lead.firstName).toBe("Bo");
  });
});

describe("connecting a Page", () => {
  it("refuses someone who is not an admin, and a wrong token", async () => {
    const input = { pageId: PAGE, pageAccessToken: TOKEN, appSecret: SECRET, pipelineId: ids.pipeline, stageId: ids.stageNew };
    await expect(saveConnection(db, { userId: ids.rep, locationId: ids.locationA }, input, meta().fetcher)).rejects.toThrow(FacebookError);
    await expect(saveConnection(db, owner, { ...input, pageAccessToken: "wrong" }, meta().fetcher)).rejects.toThrow(/Bad token/);
    await expect(saveConnection(db, owner, { ...input, appSecret: "short" }, meta().fetcher)).rejects.toThrow(/app secret/);
    expect(await getConnection(db, owner)).toBeNull();
  });

  it("checks the Page with Meta, subscribes it and saves, sending the token only in a header", async () => {
    const { fetcher, calls } = meta();
    await saveConnection(db, owner, { pageId: PAGE, pageAccessToken: TOKEN, appSecret: SECRET, pipelineId: ids.pipeline, stageId: ids.stageNew }, fetcher);
    expect(await getConnection(db, owner)).toEqual({ pageId: PAGE, pageName: "Test Floors", pipelineId: ids.pipeline, stageId: ids.stageNew, enabled: true });
    expect(calls.map((call) => call.method)).toEqual(["GET", "POST"]);
    expect(calls.every((call) => !call.url.includes(TOKEN) && !call.url.includes("access_token"))).toBe(true);
    expect(await secretsForPages(db, [PAGE])).toEqual([SECRET]);
    expect(await secretsForPages(db, ["999"])).toEqual([]);
  });

  it("keeps the saved token and secret when the form leaves them blank", async () => {
    await saveConnection(db, owner, { pageId: PAGE, pageAccessToken: "", appSecret: "", pipelineId: ids.pipeline, stageId: ids.stageNew }, meta().fetcher);
    expect(await secretsForPages(db, [PAGE])).toEqual([SECRET]);
  });

  it("is invisible to signed-in users and left out of the export", async () => {
    await expect(testDb.as(ids.owner, (client) => client.query("select * from facebook_connections"))).rejects.toThrow(/permission denied/);
    await expect(testDb.as(ids.owner, (client) => client.query("select * from facebook_leads"))).rejects.toThrow(/permission denied/);
    const all = await exportEverything(db, owner);
    expect(Object.keys(all.tables)).not.toContain("facebook_connections");
    expect(JSON.stringify(all)).not.toContain(SECRET);
    expect(JSON.stringify(all)).not.toContain(TOKEN);
  });
});

describe("receiving leads", () => {
  const ada: LeadDetails = {
    id: "9001",
    created_time: "2026-12-01T15:00:00+0000",
    ad_id: "777",
    ad_name: "Garage video",
    adset_name: "Chicago homeowners",
    campaign_id: "333",
    campaign_name: "Epoxy winter",
    form_id: "555",
    platform: "fb",
    field_data: [
      { name: "full_name", values: ["Ada Lovelace"] },
      { name: "email", values: ["ada.fb@example.test"] },
      { name: "phone_number", values: ["+13125550177"] },
      { name: "budget", values: ["$5,000+"] },
    ],
  };

  it("ignores a notice for a Page that is not connected", async () => {
    expect(await storeNotices(db, readNotices(notice("1", "424242")))).toEqual([]);
  });

  it("turns a lead into a contact, an ad source, a note and an opportunity", async () => {
    const [rowId] = await storeNotices(db, readNotices(notice("9001")));
    expect(await processLead(db, meta({ "9001": ada }).fetcher, rowId)).toBe(true);

    const contact = (await testDb.admin.query("select * from contacts where email = 'ada.fb@example.test'")).rows[0];
    expect(contact).toMatchObject({ first_name: "Ada", last_name: "Lovelace", phone: "+13125550177", source: "Facebook lead form", location_id: ids.locationA });
    expect(contact.date_added.toISOString()).toBe("2026-12-01T15:00:00.000Z");

    const sources = (await testDb.admin.query("select kind, campaign, utm_source, medium_id, session_source from contact_attributions where contact_id = $1 order by kind", [contact.id])).rows;
    expect(sources).toEqual([
      { kind: "first", campaign: "Epoxy winter", utm_source: "facebook", medium_id: "555", session_source: "Paid Social" },
      { kind: "last", campaign: "Epoxy winter", utm_source: "facebook", medium_id: "555", session_source: "Paid Social" },
    ]);

    const note = (await testDb.admin.query("select body from notes where contact_id = $1", [contact.id])).rows[0].body as string;
    expect(note).toContain("Campaign: Epoxy winter");
    expect(note).toContain("Budget: $5,000+");

    const deals = (await testDb.admin.query("select name, pipeline_stage_id, status, source from opportunities where contact_id = $1", [contact.id])).rows;
    expect(deals).toEqual([{ name: "Ada Lovelace", pipeline_stage_id: ids.stageNew, status: "open", source: "Facebook lead form" }]);

    const leads = await listLeads(db, owner);
    expect(leads[0]).toMatchObject({ status: "imported", contactId: contact.id, contactName: "Ada Lovelace", error: null });
  });

  it("does nothing when Meta sends the same lead twice", async () => {
    expect(await storeNotices(db, readNotices(notice("9001")))).toEqual([]);
    expect((await testDb.admin.query("select count(*)::int as n from contacts where email = 'ada.fb@example.test'")).rows[0].n).toBe(1);
  });

  it("matches a returning person instead of doubling them, and keeps the first ad source", async () => {
    const again: LeadDetails = { ...ada, id: "9002", campaign_name: "Spring promo", field_data: [{ name: "email", values: ["ADA.FB@example.test"] }, { name: "city", values: ["Chicago"] }] };
    const [rowId] = await storeNotices(db, readNotices(notice("9002")));
    expect(await processLead(db, meta({ "9002": again }).fetcher, rowId)).toBe(true);

    const contacts = (await testDb.admin.query("select id, first_name, city from contacts where email = 'ada.fb@example.test'")).rows;
    expect(contacts).toHaveLength(1);
    expect(contacts[0]).toMatchObject({ first_name: "Ada", city: "Chicago" });
    const sources = (await testDb.admin.query("select kind, campaign from contact_attributions where contact_id = $1 order by kind", [contacts[0].id])).rows;
    expect(sources).toEqual([{ kind: "first", campaign: "Epoxy winter" }, { kind: "last", campaign: "Spring promo" }]);
    // Still one open opportunity, not two.
    expect((await testDb.admin.query("select count(*)::int as n from opportunities where contact_id = $1", [contacts[0].id])).rows[0].n).toBe(1);
    expect((await testDb.admin.query("select count(*)::int as n from notes where contact_id = $1", [contacts[0].id])).rows[0].n).toBe(2);
  });

  it("keeps a lead that could not be fetched and imports it on a later try", async () => {
    const [rowId] = await storeNotices(db, readNotices(notice("9003")));
    expect(await processLead(db, meta().fetcher, rowId)).toBe(false);
    const failed = (await listLeads(db, owner)).find((lead) => lead.id === rowId)!;
    expect(failed.status).toBe("failed");
    expect(failed.error).toContain("Unknown lead");

    const bo: LeadDetails = { id: "9003", field_data: [{ name: "first_name", values: ["Bo"] }, { name: "phone_number", values: ["(773) 555-0142"] }] };
    expect(await retryPending(db, meta({ "9003": bo }).fetcher, ids.locationA)).toBe(1);
    expect((await listLeads(db, owner)).find((lead) => lead.id === rowId)!.status).toBe("imported");
    expect((await testDb.admin.query("select count(*)::int as n from contacts where phone = '+17735550142'")).rows[0].n).toBe(1);
  });

  it("asks for the basic fields when Meta rejects the extra ones", async () => {
    const [rowId] = await storeNotices(db, readNotices(notice("9004")));
    const calls: string[] = [];
    const fetcher: Fetcher = async (url) => {
      calls.push(url);
      if (url.includes("campaign_name")) return { ok: false, status: 400, json: async () => ({ error: { code: 100, message: "Tried accessing nonexisting field" } }) };
      return { ok: true, status: 200, json: async () => ({ id: "9004", field_data: [{ name: "email", values: ["cy@example.test"] }] }) };
    };
    expect(await processLead(db, fetcher, rowId)).toBe(true);
    // Twice for the lead; the form's questions are a separate read.
    expect(calls.filter((url) => url.includes("/9004?"))).toHaveLength(2);
  });

  it("marks a lead with nothing to identify the person as failed, without making a contact", async () => {
    const before = (await testDb.admin.query("select count(*)::int as n from contacts")).rows[0].n;
    const [rowId] = await storeNotices(db, readNotices(notice("9005")));
    expect(await processLead(db, meta({ "9005": { id: "9005", field_data: [{ name: "budget", values: ["low"] }] } }).fetcher, rowId)).toBe(false);
    expect((await testDb.admin.query("select count(*)::int as n from contacts")).rows[0].n).toBe(before);
  });

  it("never touches another business", async () => {
    expect((await testDb.admin.query("select count(*)::int as n from contacts where location_id = $1 and source = 'Facebook lead form'", [ids.locationB])).rows[0].n).toBe(0);
    await expect(getConnection(db, { userId: ids.outsider, locationId: ids.locationA })).rejects.toThrow(FacebookError);
  });
});

describe("multiple-choice answers", () => {
  const FORM = "888";
  const form = {
    id: FORM,
    questions: [
      { key: "full_name", label: "Full name", type: "FULL_NAME" },
      { key: "budget_range", label: "Budget range", type: "CUSTOM", options: [{ key: "o0", value: "$2,000 - $3,500" }, { key: "o1", value: "$5,000+" }] },
      { key: "when_would_you_like_to_start?", label: "When would you like to start?", type: "CUSTOM", options: [{ key: "o0", value: "ASAP" }] },
    ],
  };
  const lead = (id: string, email: string): LeadDetails => ({
    id,
    form_id: FORM,
    field_data: [
      { name: "full_name", values: ["Chel Gram"] },
      { name: "email", values: [email] },
      { name: "budget_range", values: ["o1"] },
      { name: "when_would_you_like_to_start?", values: ["o0"] },
    ],
  });
  let budgetField: string;

  beforeAll(async () => {
    const made = await testDb.admin.query(
      `insert into custom_fields (location_id, name, field_key, data_type, options)
       values ($1, 'Budget Range', 'contact.budget_range_fb_test', 'RADIO', '["$2,000 - $3,500", "$5,000+"]') returning id`,
      [ids.locationA],
    );
    budgetField = made.rows[0].id;
  });

  const noteFor = async (email: string) =>
    (await testDb.admin.query("select n.body from notes n join contacts c on c.id = n.contact_id where c.email = $1", [email])).rows[0].body as string;
  const budgetFor = async (email: string) =>
    (
      await testDb.admin.query(
        "select v.value from contact_custom_field_values v join contacts c on c.id = v.contact_id where c.email = $1 and v.custom_field_id = $2",
        [email, budgetField],
      )
    ).rows[0]?.value;

  it("saves the words the person picked, and fills the matching custom field", async () => {
    const [rowId] = await storeNotices(db, readNotices(notice("9101")));
    const { fetcher, calls } = meta({ "9101": lead("9101", "chel1@example.test"), [FORM]: form as unknown as LeadDetails });
    expect(await processLead(db, fetcher, rowId)).toBe(true);
    const note = await noteFor("chel1@example.test");
    expect(note).toContain("Budget range: $5,000+");
    expect(note).toContain("When would you like to start?: ASAP");
    expect(note).not.toContain("o0");
    expect(await budgetFor("chel1@example.test")).toBe("$5,000+");
    // The form is read with the token in a header, like everything else.
    expect(calls.find((call) => call.url.includes(`/${FORM}?fields=questions`))?.auth).toBe(`Bearer ${TOKEN}`);
  });

  it("still imports the lead when Meta will not share the form, and fixes it on a later try", async () => {
    const [rowId] = await storeNotices(db, readNotices(notice("9102")));
    expect(await processLead(db, meta({ "9102": lead("9102", "chel2@example.test") }).fetcher, rowId)).toBe(true);
    expect(await noteFor("chel2@example.test")).toContain("Budget range: o1");
    // The settings screen says why, so the business can see what to fix.
    const shown = (await listLeads(db, owner)).find((row) => row.id === rowId)!;
    expect(shown.status).toBe("imported");
    expect(shown.answersProblem).toContain("Facebook answered 404");

    const withForm = meta({ [FORM]: form as unknown as LeadDetails }).fetcher;
    // The timer looks once; a form Meta refused is only asked for again from settings.
    expect(await refreshAnswers(db, withForm, ids.locationA)).toBe(0);
    expect(await refreshAnswers(db, withForm, ids.locationA, true)).toBe(1);
    const note = await noteFor("chel2@example.test");
    expect(note).toContain("Budget range: $5,000+");
    expect(note).toContain("When would you like to start?: ASAP");
    expect(await budgetFor("chel2@example.test")).toBe("$5,000+");
    expect((await listLeads(db, owner)).find((row) => row.id === rowId)!.answersProblem).toBeNull();
    expect(await refreshAnswers(db, withForm, ids.locationA, true)).toBe(0);
  });

  it("fixes leads saved before forms were read, without touching what the business typed", async () => {
    const [rowId] = await storeNotices(db, readNotices(notice("9103")));
    expect(await processLead(db, meta({ "9103": lead("9103", "chel3@example.test") }).fetcher, rowId)).toBe(true);
    // As saved by the old code: no form_questions at all.
    await testDb.admin.query("update facebook_leads set details = details - 'form_questions' where id = $1", [rowId]);
    await testDb.admin.query(
      `insert into contact_custom_field_values (contact_id, custom_field_id, location_id, value)
       select contact_id, $1, location_id, '"$2,000 - $3,500"'::jsonb from facebook_leads where id = $2`,
      [budgetField, rowId],
    );
    expect(await refreshAnswers(db, meta({ [FORM]: form as unknown as LeadDetails }).fetcher)).toBe(1);
    expect(await noteFor("chel3@example.test")).toContain("Budget range: $5,000+");
    expect(await budgetFor("chel3@example.test")).toBe("$2,000 - $3,500");
  });

  it("uses choices typed on the settings screen when Meta will not share the form", async () => {
    const [rowId] = await storeNotices(db, readNotices(notice("9104")));
    expect(await processLead(db, meta({ "9104": lead("9104", "chel4@example.test") }).fetcher, rowId)).toBe(true);
    expect(await noteFor("chel4@example.test")).toContain("Budget range: o1");

    const forms = await listFormsToTeach(db, owner);
    const asked = forms.find((form) => form.formId === FORM)!;
    expect(asked.questions.map((question) => [question.key, question.seen])).toEqual([
      ["budget_range", ["o1"]],
      ["when_would_you_like_to_start?", ["o0"]],
    ]);
    await expect(listFormsToTeach(db, { userId: ids.outsider, locationId: ids.locationA })).rejects.toThrow(FacebookError);

    await saveFormChoices(db, owner, FORM, [
      { key: "budget_range", label: "Budget range", choices: ["$2,000 - $3,500", "$5,000+", ""] },
      { key: "when_would_you_like_to_start?", label: "When would you like to start?", choices: ["ASAP"] },
    ]);
    // Meta still refuses, but the saved choices are enough.
    const refusing = meta().fetcher;
    expect(await refreshAnswers(db, refusing, ids.locationA, true)).toBe(1);
    expect(await noteFor("chel4@example.test")).toContain("Budget range: $5,000+");
    expect(await budgetFor("chel4@example.test")).toBe("$5,000+");
    expect((await listLeads(db, owner)).find((row) => row.id === rowId)!.answersProblem).toBeNull();
    expect((await listFormsToTeach(db, owner)).find((form) => form.formId === FORM)).toBeUndefined();

    // A new lead from the same form comes in right the first time.
    const [nextId] = await storeNotices(db, readNotices(notice("9105")));
    expect(await processLead(db, meta({ "9105": lead("9105", "chel5@example.test") }).fetcher, nextId)).toBe(true);
    expect(await noteFor("chel5@example.test")).toContain("When would you like to start?: ASAP");
  });
});
