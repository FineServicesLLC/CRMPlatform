import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Senders } from "../src/lib/conversations";
import { createDb, type Db } from "../src/lib/db";
import { mapLead, type LeadDetails } from "../src/lib/facebook-leads";
import { getLeadAlerts, leadMessage, saveLeadAlerts, sendDueLeadAlerts, sendTestAlert } from "../src/lib/lead-alerts";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

const SITE = "https://crm.example.test";
let testDb: TestDb;
let db: Db;
let ids: Seed;
let owner: { userId: string; locationId: string };
let sent: { channel: string; to: string; body: string }[] = [];

const sender = (channel: string, fail = false) => ({
  provider: "fake",
  from: "sender",
  send: async ({ to, body }: { to: string; body: string }) => {
    if (fail) throw new Error("service down");
    sent.push({ channel, to, body });
    return { id: "1" };
  },
});
const both: Senders = { SMS: sender("SMS"), Email: sender("Email") };
const using = (senders: Senders) => async () => senders;

const details: LeadDetails = {
  id: "1",
  field_data: [
    { name: "full_name", values: ["Ada King"] },
    { name: "phone_number", values: ["+13125550100"] },
    { name: "email", values: ["ada.lead@example.test"] },
    { name: "city", values: ["Chicago"] },
    { name: "budget_range", values: ["$2,000 – $3,500"] },
  ],
};

let next = 1;
async function lead(age = "0 seconds", location = ids.locationA): Promise<string> {
  const contact = await testDb.admin.query("insert into contacts (location_id, first_name) values ($1, 'Ada') returning id", [location]);
  const row = await testDb.admin.query(
    `insert into facebook_leads (location_id, leadgen_id, page_id, status, details, contact_id, received_at)
     values ($1, $2, '123', 'imported', $3, $4, now() - $5::interval) returning id`,
    [location, `alert${next++}`, JSON.stringify(details), contact.rows[0].id, age],
  );
  return row.rows[0].id;
}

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
beforeEach(async () => {
  sent = [];
  await testDb.admin.query("delete from facebook_leads");
  await testDb.admin.query("delete from lead_alerts");
});

describe("what an alert says", () => {
  it("gives the name, number, answers and a link, in plain characters", () => {
    const message = leadMessage(mapLead(details), `${SITE}/contacts/x`);
    expect(message.text).toBe(`New Facebook lead: Ada King, (312) 555-0100\nChicago\nBudget range: $2,000 - $3,500\n${SITE}/contacts/x`);
    expect(message.subject).toBe("New lead: Ada King, (312) 555-0100");
    expect(message.email).toContain("Email: ada.lead@example.test");
  });

  it("keeps the text short and never drops the link", () => {
    const long = mapLead({ id: "1", field_data: Array.from({ length: 20 }, (_, n) => ({ name: `question_${n}`, values: ["x".repeat(300)] })) });
    const { text } = leadMessage(long, `${SITE}/contacts/x`);
    expect(text.length).toBeLessThanOrEqual(480);
    expect(text.endsWith(`${SITE}/contacts/x`)).toBe(true);
  });
});

describe("sending alerts", () => {
  it("tells the saved phone and email once, and never the lead", async () => {
    await saveLeadAlerts(db, owner, { phone: "773 555 0199", email: "Owner@Example.test" });
    await lead();
    expect(await sendDueLeadAlerts(db, using(both), SITE)).toBe(1);
    expect(await sendDueLeadAlerts(db, using(both), SITE)).toBe(0);
    expect(sent.map(({ channel, to }) => [channel, to]).sort()).toEqual([["Email", "owner@example.test"], ["SMS", "+17735550199"]]);
    expect((await getLeadAlerts(db, owner))?.lastSentAt).toBeInstanceOf(Date);
  });

  it("does not send twice when two requests run together", async () => {
    await saveLeadAlerts(db, owner, { phone: "7735550199", email: "" });
    await lead();
    const told = await Promise.all([1, 2, 3].map(() => sendDueLeadAlerts(db, using(both), SITE)));
    expect(told.reduce((a, b) => a + b)).toBe(1);
    expect(sent).toHaveLength(1);
  });

  it("sends nothing when alerts are off, and nothing about old leads", async () => {
    await lead();
    expect(await sendDueLeadAlerts(db, using(both), SITE)).toBe(0);
    await saveLeadAlerts(db, owner, { phone: "7735550199", email: "" });
    await lead("1 hour");
    await lead("0 seconds", ids.locationB);
    expect(await sendDueLeadAlerts(db, using(both), SITE)).toBe(0);
    expect(sent).toEqual([]);
  });

  it("counts one working channel as told, and shows what went wrong with the other", async () => {
    await saveLeadAlerts(db, owner, { phone: "7735550199", email: "owner@example.test" });
    await lead();
    expect(await sendDueLeadAlerts(db, using({ Email: sender("Email") }), SITE)).toBe(1);
    expect((await getLeadAlerts(db, owner))?.lastError).toContain("texting is not connected");
  });

  it("tries again later when nothing got through", async () => {
    await saveLeadAlerts(db, owner, { phone: "7735550199", email: "" });
    const id = await lead();
    expect(await sendDueLeadAlerts(db, using({ SMS: sender("SMS", true) }), SITE)).toBe(0);
    await testDb.admin.query("update facebook_leads set alert_claimed_at = now() - interval '5 minutes' where id = $1", [id]);
    expect(await sendDueLeadAlerts(db, using(both), SITE)).toBe(1);
  });
});

describe("settings", () => {
  it("is for admins only, checks what was typed, and turns off when blank", async () => {
    await expect(saveLeadAlerts(db, { userId: ids.outsider, locationId: ids.locationA }, { phone: "7735550199", email: "" })).rejects.toThrow("Only an admin");
    await expect(saveLeadAlerts(db, owner, { phone: "12", email: "" })).rejects.toThrow("phone number");
    await expect(saveLeadAlerts(db, owner, { phone: "", email: "nope" })).rejects.toThrow("email");
    await saveLeadAlerts(db, owner, { phone: "7735550199", email: "" });
    await saveLeadAlerts(db, owner, { phone: "", email: "" });
    expect(await getLeadAlerts(db, owner)).toBeNull();
  });

  it("sends a test and says which channel failed", async () => {
    await expect(sendTestAlert(db, owner, using(both), SITE)).rejects.toThrow("Save a phone number");
    await saveLeadAlerts(db, owner, { phone: "7735550199", email: "owner@example.test" });
    expect(await sendTestAlert(db, owner, using(both), SITE)).toBe("Text and Email");
    await expect(sendTestAlert(db, owner, using({ Email: sender("Email") }), SITE)).rejects.toThrow("Email sent. Text: texting is not connected");
  });
});
