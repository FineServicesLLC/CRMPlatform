import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import * as campaigns from "../src/lib/campaigns";
import { addTag, createContact, setDnd, type Actor } from "../src/lib/contacts";
import type { Sender, Senders } from "../src/lib/conversations";
import { createDb, type Db } from "../src/lib/db";
import * as reputation from "../src/lib/reputation";
import * as wf from "../src/lib/workflows";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

let test: TestDb;
let db: Db;
let s: Seed;
let owner: Actor;
let rep: Actor;
let outsider: Actor;
let ada: string;
let bo: string;
let cy: string;
let dee: string;

type Sent = { to: string; from: string; subject: string | null; body: string };
let outbox: Sent[] = [];
let nextId = 0;
let refuse: string | null = null;
const fake = (provider: string, from: string): Sender => ({
  provider,
  from,
  send: async (message) => {
    if (refuse && message.to === refuse) throw new Error("The carrier refused it");
    outbox.push(message);
    return { id: `${provider}-${++nextId}` };
  },
});
const senders: Senders = { SMS: fake("faketext", "+13125550999"), Email: fake("fakemail", "office@a.test") };
const SECRET = "test-secret-for-links";
const SITE = "https://crm.example.test";
// 10:00 in Chicago, inside texting hours. 23:30 in Chicago is outside them.
const DAY = new Date("2026-12-08T16:00:00Z");
const NIGHT = new Date("2026-12-09T05:30:00Z");
const run = (now: Date, extra: { limit?: number } = {}) =>
  campaigns.runDueCampaigns(db, { now, senders, siteBase: SITE, secret: SECRET, ...extra });

beforeAll(async () => {
  test = await createTestDb();
  s = await seed(test);
  db = createDb(test.url);
  owner = { userId: s.owner, locationId: s.locationA };
  rep = { userId: s.rep, locationId: s.locationA };
  outsider = { userId: s.outsider, locationId: s.locationB };
  await test.admin.query("update locations set address = '1 Main St', city = 'Chicago', state = 'IL', postal_code = '60601' where id = $1", [
    s.locationA,
  ]);
  ada = await createContact(db, owner, { firstName: "Ada", lastName: "Lovelace", email: "ada@example.test", phone: "3125550100" });
  bo = await createContact(db, owner, { firstName: "Bo", lastName: "Nophone", email: "bo@example.test" });
  cy = await createContact(db, owner, { firstName: "Cy", phone: "3125550102" });
  dee = await createContact(db, owner, { firstName: "Dee", phone: "3125550103", email: "dee@example.test" });
  await addTag(db, owner, ada, "past customer");
  await addTag(db, owner, bo, "past customer");
  await setDnd(db, owner, dee, true);
});

beforeEach(() => {
  outbox = [];
  refuse = null;
});

afterAll(async () => {
  await db.end();
  await test.close();
});

describe("writing a campaign", () => {
  it("is for admins, and needs a name and a kind", async () => {
    await expect(campaigns.createCampaign(db, rep, { name: "x", channel: "SMS" })).rejects.toThrow(/admin/);
    await expect(campaigns.createCampaign(db, owner, { name: " ", channel: "SMS" })).rejects.toThrow(/name/);
    await expect(campaigns.createCampaign(db, owner, { name: "x", channel: "Fax" })).rejects.toThrow(/text or email/);
    await expect(campaigns.createCampaign(db, { userId: s.outsider, locationId: s.locationA }, { name: "x", channel: "SMS" })).rejects.toThrow(/admin/);
  });

  it("counts who matches and who can really be reached", async () => {
    expect(await campaigns.countAudience(db, owner, "SMS", { kind: "all" })).toEqual({ matching: 4, reachable: 2 });
    expect(await campaigns.countAudience(db, owner, "Email", { kind: "all" })).toEqual({ matching: 4, reachable: 2 });
    expect(await campaigns.countAudience(db, owner, "SMS", { kind: "tag", tag: "Past Customer" })).toEqual({ matching: 2, reachable: 1 });
    expect(await campaigns.countAudience(db, outsider, "SMS", { kind: "all" })).toEqual({ matching: 0, reachable: 0 });
  });

  it("saves a draft, and refuses to send one that is not ready", async () => {
    const id = await campaigns.createCampaign(db, owner, { name: "Spring offer", channel: "Email" });
    await expect(campaigns.sendCampaign(db, owner, id, { now: DAY, senders })).rejects.toThrow(/Write the message/);
    await campaigns.updateCampaign(db, owner, id, { name: "Spring offer", subject: "", body: "Hello", audienceKind: "all", tag: "" });
    await expect(campaigns.sendCampaign(db, owner, id, { now: DAY, senders })).rejects.toThrow(/subject/);
    await expect(
      campaigns.updateCampaign(db, owner, id, { name: "Spring offer", subject: "Hi", body: "Hello", audienceKind: "tag", tag: "" }),
    ).rejects.toThrow(/tag/);
    await campaigns.updateCampaign(db, owner, id, { name: "Spring offer", subject: "Hi", body: "Hello", audienceKind: "all", tag: "" });
    await expect(campaigns.sendCampaign(db, owner, id, { now: DAY, senders: {} })).rejects.toThrow(/not connected/);
    await expect(campaigns.sendCampaign(db, rep, id, { now: DAY, senders })).rejects.toThrow(/admin/);
    await expect(campaigns.sendCampaign(db, owner, id, { now: DAY, when: new Date(DAY.getTime() - 3600000), senders })).rejects.toThrow(/passed/);
    expect((await campaigns.getCampaign(db, owner, id))!.status).toBe("draft");
    expect(await campaigns.getCampaign(db, outsider, id)).toBeNull();
    await campaigns.deleteCampaign(db, owner, id);
    expect(await campaigns.getCampaign(db, owner, id)).toBeNull();
  });
});

describe("sending an email campaign", () => {
  let id: string;

  it("fixes the list, sends each person their own copy, and finishes", async () => {
    id = await campaigns.createCampaign(db, owner, { name: "Winter check-in", channel: "Email" });
    await campaigns.updateCampaign(db, owner, id, {
      name: "Winter check-in",
      subject: "{{contact.first_name}}, a quick hello",
      body: "Hi {{contact.first_name}}, how is the floor holding up?",
      audienceKind: "tag",
      tag: "past customer",
    });
    expect(await campaigns.sendCampaign(db, owner, id, { now: DAY, senders })).toBe(2);
    await expect(campaigns.sendCampaign(db, owner, id, { now: DAY, senders })).rejects.toThrow(/already/);
    await expect(
      campaigns.updateCampaign(db, owner, id, { name: "x", subject: "x", body: "x", audienceKind: "all", tag: "" }),
    ).rejects.toThrow(/draft/);
    // Someone tagged afterwards is not added to a list that is already fixed.
    await addTag(db, owner, cy, "past customer");

    expect(await run(DAY)).toBe(2);
    expect(outbox.map((message) => message.to).sort()).toEqual(["ada@example.test", "bo@example.test"]);
    const toAda = outbox.find((message) => message.to === "ada@example.test")!;
    expect(toAda.subject).toBe("Ada, a quick hello");
    expect(toAda.body).toContain("Hi Ada, how is the floor holding up?");
    expect(toAda.body).toContain("Location A\n1 Main St, Chicago, IL 60601");
    expect(toAda.body).toContain(`Unsubscribe: ${SITE}/u/${campaigns.unsubscribeToken(ada, SECRET)}`);

    const done = (await campaigns.getCampaign(db, owner, id))!;
    expect(done.status).toBe("sent");
    expect(done.counts).toEqual({ pending: 0, sent: 2, failed: 0, skipped: 0 });
    // Running again sends nothing twice.
    expect(await run(DAY)).toBe(0);
    expect(outbox).toHaveLength(2);
    const saved = await test.admin.query("select source, status from messages where contact_id = $1", [ada]);
    expect(saved.rows).toEqual([{ source: "campaign", status: "sent" }]);
    expect((await campaigns.listRecipients(db, owner, id)).map((row) => row.status)).toEqual(["sent", "sent"]);
    expect(await campaigns.listRecipients(db, outsider, id)).toEqual([]);
  });

  it("lets a person unsubscribe with their own link, and only with a real one", async () => {
    const token = campaigns.unsubscribeToken(bo, SECRET);
    expect(await campaigns.unsubscribeTarget(db, token, SECRET)).toEqual({ business: "Location A" });
    expect(await campaigns.unsubscribeTarget(db, `${bo}.${"0".repeat(32)}`, SECRET)).toBeNull();
    expect(await campaigns.unsubscribe(db, campaigns.unsubscribeToken(bo, "another-secret"), SECRET)).toBe(false);
    expect(await campaigns.unsubscribe(db, "nonsense", SECRET)).toBe(false);
    expect(await campaigns.unsubscribe(db, token, "")).toBe(false);
    // Looking changes nothing; pressing the button does.
    expect((await campaigns.countAudience(db, owner, "Email", { kind: "tag", tag: "past customer" })).reachable).toBe(2);
    expect(await campaigns.unsubscribe(db, token, SECRET)).toBe(true);
    expect((await campaigns.countAudience(db, owner, "Email", { kind: "tag", tag: "past customer" })).reachable).toBe(1);
  });
});

describe("sending a text campaign", () => {
  it("waits for daytime, adds the opt-out line, and records a refusal without stopping", async () => {
    const id = await campaigns.createCampaign(db, owner, { name: "Openings", channel: "SMS" });
    await campaigns.updateCampaign(db, owner, id, {
      name: "Openings",
      subject: "",
      body: "Hi {{contact.first_name}}, we have two openings this month.",
      audienceKind: "all",
      tag: "",
    });
    expect(await campaigns.sendCampaign(db, owner, id, { now: NIGHT, senders })).toBe(2);
    expect(await run(NIGHT)).toBe(0);
    expect((await campaigns.getCampaign(db, owner, id))!.status).toBe("scheduled");

    refuse = "+13125550102";
    const morning = new Date(NIGHT.getTime() + 10 * 3600000);
    expect(await run(morning, { limit: 1 })).toBe(1);
    expect((await campaigns.getCampaign(db, owner, id))!.status).toBe("sending");
    expect(await run(morning)).toBe(1);
    expect(outbox).toEqual([
      { to: "+13125550100", from: "+13125550999", subject: null, body: "Hi Ada, we have two openings this month.\nReply STOP to opt out." },
    ]);
    const done = (await campaigns.getCampaign(db, owner, id))!;
    expect(done.status).toBe("sent");
    expect(done.counts).toEqual({ pending: 0, sent: 1, failed: 1, skipped: 0 });
    const failed = (await campaigns.listRecipients(db, owner, id))[0];
    expect(failed).toMatchObject({ contactId: cy, status: "failed", result: "Not sent: The carrier refused it" });
  });

  it("does not repeat the opt-out line when the message already says how to stop", () => {
    const business = { name: "B", address: null, city: null, state: null, postal_code: null };
    const links = { siteBase: "", secret: "" };
    expect(campaigns.finishBody("SMS", "Sale today. Text STOP to end.", { id: ada }, business, links)).toBe("Sale today. Text STOP to end.");
    expect(campaigns.finishBody("Email", "Hello", { id: ada }, business, links)).toBe(
      "Hello\n\n--\nB\nTo stop these emails, reply with the word unsubscribe.",
    );
  });

  it("goes out at the time it was scheduled for, and can be stopped before then", async () => {
    const id = await campaigns.createCampaign(db, owner, { name: "Later", channel: "SMS" });
    await campaigns.updateCampaign(db, owner, id, { name: "Later", subject: "", body: "Hello", audienceKind: "all", tag: "" });
    const when = new Date(DAY.getTime() + 2 * 3600000);
    await campaigns.sendCampaign(db, owner, id, { now: DAY, when, senders });
    expect(await run(DAY)).toBe(0);
    await expect(campaigns.deleteCampaign(db, owner, id)).rejects.toThrow(/Stop the campaign/);
    await expect(campaigns.cancelCampaign(db, rep, id)).rejects.toThrow(/admin/);
    await campaigns.cancelCampaign(db, owner, id);
    expect(await run(when)).toBe(0);
    expect(outbox).toEqual([]);
    const stopped = (await campaigns.getCampaign(db, owner, id))!;
    expect(stopped.status).toBe("cancelled");
    expect(stopped.counts).toEqual({ pending: 0, sent: 0, failed: 0, skipped: 2 });
    await campaigns.deleteCampaign(db, owner, id);
  });

  it("leaves out someone who opts out after the list was fixed", async () => {
    const id = await campaigns.createCampaign(db, owner, { name: "Opt out", channel: "SMS" });
    await campaigns.updateCampaign(db, owner, id, { name: "Opt out", subject: "", body: "Hello", audienceKind: "all", tag: "" });
    await campaigns.sendCampaign(db, owner, id, { now: DAY, senders });
    await setDnd(db, owner, cy, true);
    expect(await run(DAY)).toBe(2);
    expect(outbox.map((message) => message.to)).toEqual(["+13125550100"]);
    expect((await campaigns.getCampaign(db, owner, id))!.counts).toEqual({ pending: 0, sent: 1, failed: 0, skipped: 1 });
    await setDnd(db, owner, cy, false);
  });

  it("keeps the list out of other hands", async () => {
    const tables = ["campaigns", "campaign_recipients", "review_requests", "reputation_settings"];
    for (const table of tables) {
      const seen = await test.as(s.outsider, (client) => client.query(`select 1 from ${table}`));
      expect([table, seen.rowCount]).toEqual([table, 0]);
    }
    const write = test
      .as(s.owner, (client) => client.query("update campaign_recipients set status = 'pending'"))
      .then(() => "allowed", (error: Error) => error.message);
    expect(await write).toMatch(/permission denied/);
  });
});

describe("asking for a review", () => {
  it("needs a real https link, and the link kept in the wording", async () => {
    expect(reputation.cleanReviewLink(" g.page/r/abc/review ")).toBe("https://g.page/r/abc/review");
    expect(() => reputation.cleanReviewLink("http://g.page/r/abc")).toThrow(/https/);
    expect(() => reputation.cleanReviewLink("not a link")).toThrow(/does not look right/);
    const input = { reviewLink: "https://g.page/r/abc/review", smsBody: "", emailSubject: "", emailBody: "" };
    await expect(reputation.saveSettings(db, rep, input)).rejects.toThrow(/admin/);
    await expect(reputation.saveSettings(db, owner, { ...input, smsBody: "Please review us" })).rejects.toThrow(/review_link/);
    await expect(reputation.sendRequest(db, owner, ada, "SMS", { senders, siteBase: SITE })).rejects.toThrow(/add your review link/);
    await reputation.saveSettings(db, owner, input);
    expect(await reputation.getSettings(db, owner)).toMatchObject({ reviewLink: "https://g.page/r/abc/review", smsBody: reputation.DEFAULTS.smsBody });
    expect((await reputation.getSettings(db, outsider)).reviewLink).toBeNull();
  });

  it("saves the link and the wording apart, so changing one leaves the other", async () => {
    await reputation.saveWording(db, owner, { smsBody: "Review us? {{review_link}}", emailSubject: "", emailBody: "" });
    expect(await reputation.getSettings(db, owner)).toMatchObject({ reviewLink: "https://g.page/r/abc/review", smsBody: "Review us? {{review_link}}" });
    await reputation.saveReviewLink(db, owner, "https://g.page/r/xyz/review");
    expect(await reputation.getSettings(db, owner)).toMatchObject({ reviewLink: "https://g.page/r/xyz/review", smsBody: "Review us? {{review_link}}" });
    await expect(reputation.saveReviewLink(db, rep, "https://g.page/r/nope")).rejects.toThrow(/admin/);
    await reputation.saveWording(db, owner, { smsBody: "", emailSubject: "", emailBody: "" });
    await reputation.saveReviewLink(db, owner, "https://g.page/r/abc/review");
  });

  it("looks the business up on Google by its name and town unless the admin types something else", async () => {
    const start = await reputation.getSettings(db, owner);
    expect(start.listingTyped).toBe(false);
    expect(start.listing).toContain("Location A");
    expect(reputation.listingFrameUrl("Fine Floors & Co, Chicago")).toBe("https://www.google.com/maps?q=Fine%20Floors%20%26%20Co%2C%20Chicago&output=embed");
    expect(reputation.listingFrameUrl("  ")).toBeNull();
    await expect(reputation.saveListing(db, rep, "x")).rejects.toThrow(/admin/);
    await reputation.saveListing(db, owner, "  Fine   Floors Chicago IL ");
    expect(await reputation.getSettings(db, owner)).toMatchObject({ listing: "Fine Floors Chicago IL", listingTyped: true, reviewLink: "https://g.page/r/abc/review" });
    await reputation.saveListing(db, owner, "");
    expect((await reputation.getSettings(db, owner)).listingTyped).toBe(false);
  });

  it("sends by text with its own link, and counts the tap once", async () => {
    // The rep only sees contacts assigned to them, so cannot message this one.
    await expect(reputation.sendRequest(db, rep, ada, "SMS", { senders, siteBase: SITE })).rejects.toThrow(/not found/);
    await reputation.sendRequest(db, owner, ada, "SMS", { senders, siteBase: SITE });
    expect(outbox).toHaveLength(1);
    const link = /https:\/\/crm\.example\.test\/r\/([a-z0-9]{16})/.exec(outbox[0].body)!;
    expect(outbox[0].body).toBe(`Hi Ada, thanks for choosing Location A! Would you take a minute to leave us a review? ${link[0]}`);
    expect(await reputation.getStats(db, owner)).toEqual({ sent: 1, clicked: 0, failed: 0 });

    const first = new Date("2026-12-08T17:00:00Z");
    expect(await reputation.followLink(db, link[1], first)).toBe("https://g.page/r/abc/review");
    expect(await reputation.followLink(db, link[1], new Date("2026-12-09T17:00:00Z"))).toBe("https://g.page/r/abc/review");
    expect(await reputation.followLink(db, "a".repeat(16))).toBeNull();
    expect(await reputation.followLink(db, "../etc")).toBeNull();
    const [request] = await reputation.listRequests(db, owner);
    expect(request).toMatchObject({ contactId: ada, channel: "SMS", status: "sent", source: "app", clickedAt: first });
    expect(await reputation.getStats(db, owner)).toEqual({ sent: 1, clicked: 1, failed: 0 });
    expect(await reputation.listRequests(db, outsider)).toEqual([]);
  });

  it("says why when it could not go, and keeps the record", async () => {
    await expect(reputation.sendRequest(db, owner, bo, "SMS", { senders, siteBase: SITE })).rejects.toThrow(/no phone number/);
    await expect(reputation.sendRequest(db, owner, dee, "Email", { senders, siteBase: SITE })).rejects.toThrow(/opted out/);
    await expect(reputation.sendRequest(db, outsider, ada, "SMS", { senders, siteBase: SITE })).rejects.toThrow(/not found/);
    await expect(reputation.sendRequest(db, owner, ada, "Pigeon", { senders })).rejects.toThrow(/text or email/);
    expect(outbox).toEqual([]);
    expect(await reputation.getStats(db, owner)).toMatchObject({ sent: 1, failed: 2 });
  });

  it("uses the business's own wording for email", async () => {
    await reputation.saveSettings(db, owner, {
      reviewLink: "https://g.page/r/abc/review",
      smsBody: "",
      emailSubject: "{{contact.first_name}}, how did we do?",
      emailBody: "Hi {{contact.first_name}},\nReview {{business.name}} here: {{review_link}}",
    });
    await reputation.sendRequest(db, owner, ada, "Email", { senders, siteBase: "" });
    expect(outbox).toEqual([
      {
        to: "ada@example.test",
        from: "office@a.test",
        subject: "Ada, how did we do?",
        body: "Hi Ada,\nReview Location A here: https://g.page/r/abc/review",
      },
    ]);
  });

  it("can be a workflow step", async () => {
    await expect(wf.createWorkflow(db, owner, { name: "x", trigger: "tag_added", triggerConfig: { tag: "job done" } }).then((id) => wf.addStep(db, owner, id, "review_request", { channel: "fax" }))).rejects.toThrow(/text or email/);
    const id = await wf.createWorkflow(db, owner, { name: "Ask after the job", trigger: "tag_added", triggerConfig: { tag: "finished" } });
    await wf.addStep(db, owner, id, "review_request", { channel: "sms" });
    expect((await wf.getWorkflow(db, owner, id))!.steps.map((step) => wf.describeStep(step.action, step.config))).toEqual([
      "Ask for a review by text",
    ]);
    await wf.setPublished(db, owner, id, true);
    await addTag(db, owner, cy, "finished");
    await wf.runDueWorkflows(db, { senders });
    expect(outbox).toHaveLength(1);
    expect(outbox[0].to).toBe("+13125550102");
    expect(outbox[0].body).toMatch(/^Hi Cy, thanks for choosing Location A!/);
    const [latest] = await reputation.listRequests(db, owner);
    expect(latest).toMatchObject({ contactId: cy, source: "workflow", status: "sent" });
    const [history] = await wf.listRuns(db, owner, id);
    expect(history.log.map((entry) => entry.result)).toEqual(["Sent a review request by text"]);
  });
});
