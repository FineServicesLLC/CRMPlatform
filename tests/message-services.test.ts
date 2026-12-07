import { createHmac } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createContact, setDnd, type Actor } from "../src/lib/contacts";
import { listMessages, logPhoneText, openConversation, sendFromSystem, sendMessage } from "../src/lib/conversations";
import { createDb, type Db } from "../src/lib/db";
import {
  channelsOn,
  chooseQuoNumber,
  disconnectQuo,
  getServiceSettings,
  quoListener,
  quoSignatureMatches,
  saveEmail,
  saveQuoKey,
  sendTestEmail,
  ServiceError,
  type Fetcher,
} from "../src/lib/message-services";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

let test: TestDb;
let db: Db;
let s: Seed;
let owner: Actor;
let rep: Actor;
let outsider: Actor;
let ada: string;

type Call = { url: string; method: string; headers: Record<string, string>; body: unknown };
let calls: Call[] = [];
let sentCount = 0;
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

/** Stands in for Quo and Resend, answering the way their documentation says they do. */
const outside =
  (answers: { numbers?: unknown[]; send?: () => Response } = {}): Fetcher =>
  async (url, init) => {
    const method = init?.method ?? "GET";
    calls.push({ url, method, headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body ? JSON.parse(String(init.body)) : null });
    if ((init?.headers as Record<string, string>).authorization === "wrong-key-000") return json(401, { title: "Unauthorized", message: "nope" });
    if (url === "https://api.quo.com/phone-numbers?limit=50") {
      return json(200, { data: answers.numbers ?? [{ id: "PNone", phoneNumber: "+17735550001", name: "Primary" }], nextCursor: null });
    }
    if (url === "https://api.quo.com/webhooks" && method === "POST") return json(201, { data: { id: "77", key: `whsec_${Buffer.from("listener-key").toString("base64")}` } });
    if (url.startsWith("https://api.quo.com/webhooks/") && method === "DELETE") return new Response(null, { status: 204 });
    if (url === "https://api.quo.com/messages") return answers.send?.() ?? json(202, { data: { id: `ACtext${++sentCount}`, status: "queued" } });
    if (url === "https://api.resend.com/emails") return answers.send?.() ?? json(200, { id: `re_${++sentCount}` });
    return json(404, { title: "Not Found" });
  };

const SITE = "https://crm.example.test";

beforeAll(async () => {
  test = await createTestDb();
  s = await seed(test);
  db = createDb(test.url);
  owner = { userId: s.owner, locationId: s.locationA };
  rep = { userId: s.rep, locationId: s.locationA };
  outsider = { userId: s.outsider, locationId: s.locationB };
  ada = await createContact(db, owner, { firstName: "Ada", lastName: "Lovelace", email: "ada@example.test", phone: "3125550100" });
});

afterAll(async () => {
  await db.end();
  await test.close();
});

describe("who can see the keys", () => {
  it("gives signed-in users and visitors no access to the table", async () => {
    await expect(test.as(s.owner, (client) => client.query("select * from message_services"))).rejects.toThrow(/permission denied/);
    await expect(test.as(null, (client) => client.query("select * from message_services"))).rejects.toThrow(/permission denied/);
  });

  it("lets only an admin change or read the settings", async () => {
    await expect(saveQuoKey(db, rep, "a-real-looking-key", outside(), SITE)).rejects.toThrow(/Only an admin/);
    await expect(saveEmail(db, rep, { apiKey: "re_abcdefghij", from: "a@b.test", replyTo: "" })).rejects.toThrow(/Only an admin/);
    await expect(getServiceSettings(db, rep)).rejects.toThrow(/Only an admin/);
  });
});

describe("before anything is connected", () => {
  it("says both channels are off and refuses to send", async () => {
    expect(await channelsOn(db, s.locationA)).toEqual({ sms: false, email: false });
    const id = await openConversation(db, owner, ada);
    await expect(sendMessage(db, owner, id, { channel: "SMS", body: "Hi" })).rejects.toThrow(/Texting is not connected yet/);
  });

  it("keeps a copy of a text sent from the person's own phone, and never calls it delivered", async () => {
    const id = await openConversation(db, owner, ada);
    const logged = await logPhoneText(db, owner, id, "On my way, 10 minutes out.");
    expect(logged.to).toBe("+13125550100");
    const texts = await listMessages(db, owner, id, 200, "SMS");
    expect(texts.at(-1)).toMatchObject({ body: "On my way, 10 minutes out.", provider: "own_phone", status: "sent", direction: "outbound" });
    expect(await listMessages(db, owner, id, 200, "Email")).toEqual([]);
  });

  it("will not hand a text to the phone for someone on do not disturb", async () => {
    const quiet = await createContact(db, owner, { firstName: "Quiet", phone: "3125550111" });
    await setDnd(db, owner, quiet, true);
    const id = await openConversation(db, owner, quiet);
    await expect(logPhoneText(db, owner, id, "Hello")).rejects.toThrow(/do not disturb/);
  });
});

describe("connecting Quo", () => {
  it("refuses a key Quo does not accept, and saves nothing", async () => {
    await expect(saveQuoKey(db, owner, "wrong-key-000", outside(), SITE)).rejects.toThrow(/did not accept that API key/);
    expect((await getServiceSettings(db, owner)).quo.keySaved).toBe(false);
  });

  it("with several numbers, waits for one to be picked", async () => {
    const two = [
      { id: "PNone", phoneNumber: "+17735550001", name: "Primary" },
      { id: "PNtwo", phoneNumber: "+17735550002", name: "Second" },
    ];
    await saveQuoKey(db, owner, "quo-key-abcdef", outside({ numbers: two }), SITE);
    const settings = await getServiceSettings(db, owner);
    expect(settings.quo).toMatchObject({ keySaved: true, number: null });
    expect(settings.quo.choices.map((item) => item.id)).toEqual(["PNone", "PNtwo"]);
    expect(await channelsOn(db, s.locationA)).toEqual({ sms: false, email: false });
    expect(JSON.stringify(settings)).not.toContain("quo-key-abcdef");

    calls = [];
    await chooseQuoNumber(db, owner, "PNtwo", outside({ numbers: two }), SITE);
    const made = calls.find((call) => call.url === "https://api.quo.com/webhooks");
    expect(made?.headers).toMatchObject({ authorization: "quo-key-abcdef", "quo-api-version": "2026-03-30" });
    expect(made?.body).toMatchObject({
      url: "https://crm.example.test/api/quo/webhook",
      resourceIds: ["PNtwo"],
      events: ["message.received", "message.delivered", "message.failed", "message.undelivered"],
    });
    expect((await getServiceSettings(db, owner)).quo.number).toBe("+17735550002");
    expect(await channelsOn(db, s.locationA)).toEqual({ sms: true, email: false });
    expect(await quoListener(db, "PNtwo")).toMatchObject({ locationId: s.locationA });
    expect(await quoListener(db, "PNone")).toBeNull();
  });

  it("will not let a second business take the same number", async () => {
    await expect(saveQuoKey(db, outsider, "quo-key-other1", outside({ numbers: [{ id: "PNtwo", phoneNumber: "+17735550002", name: "" }] }), SITE)).rejects.toThrow(
      /already connected to another business/,
    );
  });

  it("sends a text the way Quo's API asks, and records the receipt", async () => {
    calls = [];
    const id = await openConversation(db, owner, ada);
    const { sendersFor } = await import("../src/lib/message-services");
    const result = await sendMessage(db, owner, id, { channel: "SMS", body: "Your estimate is ready." }, await sendersFor(db, s.locationA, outside()));
    expect(result.status).toBe("sent");
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      url: "https://api.quo.com/messages",
      method: "POST",
      body: { content: "Your estimate is ready.", from: "PNtwo", to: ["+13125550100"] },
    });
    expect(calls[0].headers.authorization).toBe("quo-key-abcdef");
    const last = (await listMessages(db, owner, id, 200, "SMS")).at(-1);
    expect(last).toMatchObject({ provider: "quo", status: "sent", from: "+17735550002" });
  });

  it("explains an empty credit balance in plain words", async () => {
    const id = await openConversation(db, owner, ada);
    const { sendersFor } = await import("../src/lib/message-services");
    const broke = outside({ send: () => json(402, { title: "Not Enough Credits", message: "The organization does not have enough prepaid credits to send the message" }) });
    const result = await sendMessage(db, owner, id, { channel: "SMS", body: "Hi" }, await sendersFor(db, s.locationA, broke));
    expect(result).toMatchObject({ status: "failed" });
    expect(result.error).toMatch(/out of prepaid texting credits/);
  });

  it("lets a workflow text through the same connection, and honors an opt-out", async () => {
    const { sendersFor } = await import("../src/lib/message-services");
    const senders = await sendersFor(db, s.locationA, outside());
    const target = { locationId: s.locationA, contactId: ada };
    calls = [];
    expect(await db.asSystem((client) => sendFromSystem(client, target, { channel: "SMS", body: "Thanks for reaching out." }, senders))).toBe("Sent a text");
    expect(calls).toHaveLength(1);
    expect(await db.asSystem((client) => sendFromSystem(client, target, { channel: "Email", subject: "Hi", body: "Hi" }, senders))).toBe(
      "Not sent: email sending is not connected yet",
    );
    const quiet = await createContact(db, owner, { firstName: "Stop", phone: "3125550122" });
    await setDnd(db, owner, quiet, true);
    calls = [];
    expect(
      await db.asSystem((client) => sendFromSystem(client, { locationId: s.locationA, contactId: quiet }, { channel: "SMS", body: "Hi" }, senders)),
    ).toBe("Not sent: this contact has opted out of texts");
    expect(calls).toHaveLength(0);
  });

  it("disconnecting removes the key and the listener", async () => {
    calls = [];
    await disconnectQuo(db, owner, outside());
    expect(calls.some((call) => call.method === "DELETE" && call.url === "https://api.quo.com/webhooks/77")).toBe(true);
    expect(await channelsOn(db, s.locationA)).toEqual({ sms: false, email: false });
    expect(await quoListener(db, "PNtwo")).toBeNull();
  });
});

describe("Quo's webhook signature", () => {
  // Built by hand from Quo's signature page: HMAC-SHA256 over "id.timestamp.body",
  // with the key base64-decoded after "whsec_", the result base64-encoded.
  const keyBytes = Buffer.from("a signing key for the test only");
  const key = `whsec_${keyBytes.toString("base64")}`;
  const body = JSON.stringify({ id: "EV1", type: "message.received", data: { resource: { id: "AC1", text: "Hi" } } });
  const now = new Date("2026-12-07T18:00:00Z");
  const timestamp = String(Math.floor(now.getTime() / 1000));
  const sign = (id: string, ts: string, raw: string) => `v1,${createHmac("sha256", keyBytes).update(`${id}.${ts}.${raw}`).digest("base64")}`;

  it("accepts a correctly signed report, including one of several signatures", () => {
    const signature = sign("msg_1", timestamp, body);
    expect(quoSignatureMatches(key, { id: "msg_1", timestamp, signature }, body, now)).toBe(true);
    expect(quoSignatureMatches(key, { id: "msg_1", timestamp, signature: `v1,AAAA ${signature}` }, body, now)).toBe(true);
  });

  it("refuses a changed body, a wrong key, an old report and missing headers", () => {
    const signature = sign("msg_1", timestamp, body);
    expect(quoSignatureMatches(key, { id: "msg_1", timestamp, signature }, body.replace("Hi", "Ho"), now)).toBe(false);
    expect(quoSignatureMatches(`whsec_${Buffer.from("other").toString("base64")}`, { id: "msg_1", timestamp, signature }, body, now)).toBe(false);
    expect(quoSignatureMatches(key, { id: "msg_2", timestamp, signature }, body, now)).toBe(false);
    const old = String(Number(timestamp) - 301);
    expect(quoSignatureMatches(key, { id: "msg_1", timestamp: old, signature: sign("msg_1", old, body) }, body, now)).toBe(false);
    expect(quoSignatureMatches(key, { id: null, timestamp, signature }, body, now)).toBe(false);
    expect(quoSignatureMatches(key, { id: "msg_1", timestamp, signature: null }, body, now)).toBe(false);
  });
});

describe("connecting email", () => {
  it("checks the from address and keeps the key out of what the screen gets", async () => {
    await expect(saveEmail(db, owner, { apiKey: "re_abcdefghij", from: "not an address", replyTo: "" })).rejects.toThrow(ServiceError);
    await saveEmail(db, owner, { apiKey: "re_abcdefghij", from: "Fine Co <Office@Example.test>", replyTo: "me@example.test" });
    const settings = await getServiceSettings(db, owner);
    expect(settings.email).toEqual({ keySaved: true, from: "Fine Co <office@example.test>", replyTo: "me@example.test" });
    expect(JSON.stringify(settings)).not.toContain("re_abcdefghij");
    expect(await channelsOn(db, s.locationA)).toEqual({ sms: false, email: true });
    expect(await channelsOn(db, s.locationB)).toEqual({ sms: false, email: false });
  });

  it("sends an email the way Resend's API asks", async () => {
    calls = [];
    const { sendersFor } = await import("../src/lib/message-services");
    const id = await openConversation(db, owner, ada);
    const result = await sendMessage(db, owner, id, { channel: "Email", subject: "Your estimate", body: "Attached." }, await sendersFor(db, s.locationA, outside()));
    expect(result.status).toBe("sent");
    expect(calls[0]).toMatchObject({
      url: "https://api.resend.com/emails",
      method: "POST",
      body: { from: "Fine Co <office@example.test>", to: ["ada@example.test"], subject: "Your estimate", text: "Attached.", reply_to: "me@example.test" },
    });
    expect(calls[0].headers.authorization).toBe("Bearer re_abcdefghij");
  });

  it("sends a test email and passes on Resend's refusal in plain words", async () => {
    expect(await sendTestEmail(db, owner, "owner@example.test", outside())).toMatch(/^re_\d+$/);
    const full = outside({ send: () => json(429, { name: "daily_quota_exceeded", message: "You have reached your daily email sending quota." }) });
    await expect(sendTestEmail(db, owner, "owner@example.test", full)).rejects.toThrow(/100 a day/);
  });
});
