import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createContact, setDnd, type Actor } from "../src/lib/contacts";
import {
  addInternalComment,
  ConversationError,
  countUnread,
  getConversation,
  listConversations,
  listMessages,
  markRead,
  markUnread,
  openConversation,
  receiveMessage,
  sendMessage,
  setStarred,
  updateDeliveryStatus,
  type Sender,
  type Senders,
} from "../src/lib/conversations";
import { createDb, type Db } from "../src/lib/db";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

let test: TestDb;
let db: Db;
let s: Seed;
let owner: Actor;
let rep: Actor;
let outsider: Actor;
let ada: string;
let bo: string;

type Sent = { to: string; from: string; subject: string | null; body: string };
let outbox: Sent[] = [];
let nextId = 0;
const fake = (provider: string, from: string, fail = false): Sender => ({
  provider,
  from,
  send: async (message) => {
    if (fail) throw new Error("The carrier refused it");
    outbox.push(message);
    return { id: `${provider}-${++nextId}` };
  },
});
const senders: Senders = { SMS: fake("faketext", "+13125550999"), Email: fake("fakemail", "office@a.test") };

beforeAll(async () => {
  test = await createTestDb();
  s = await seed(test);
  db = createDb(test.url);
  owner = { userId: s.owner, locationId: s.locationA };
  rep = { userId: s.rep, locationId: s.locationA };
  outsider = { userId: s.outsider, locationId: s.locationB };
  ada = await createContact(db, owner, { firstName: "Ada", lastName: "Lovelace", email: "ada@example.test", phone: "3125550100" });
  bo = await createContact(db, owner, { firstName: "Bo", lastName: "Nophone" });
});

afterAll(async () => {
  await db.end();
  await test.close();
});

describe("threads", () => {
  it("keeps one thread per contact", async () => {
    const first = await openConversation(db, owner, ada);
    expect(await openConversation(db, owner, ada)).toBe(first);
    const thread = await getConversation(db, owner, first);
    expect(thread).toMatchObject({ contactName: "Ada Lovelace", phone: "+13125550100", unreadCount: 0, starred: false, blocked: [] });
  });

  it("refuses a contact that does not exist or belongs to someone else", async () => {
    await expect(openConversation(db, outsider, ada)).rejects.toThrow(/not found/);
    await expect(openConversation(db, { userId: s.outsider, locationId: s.locationA }, ada)).rejects.toThrow(/not found/);
    await expect(openConversation(db, owner, "nope")).rejects.toThrow(ConversationError);
  });

  it("stars, and marks read and unread", async () => {
    const id = await openConversation(db, owner, ada);
    await setStarred(db, owner, id, true);
    await markUnread(db, owner, id);
    expect(await getConversation(db, owner, id)).toMatchObject({ starred: true, unreadCount: 1 });
    expect(await countUnread(db, owner)).toBe(1);
    expect((await listConversations(db, owner, { filter: "unread" })).map((row) => row.id)).toEqual([id]);
    expect((await listConversations(db, owner, { filter: "starred" })).map((row) => row.id)).toEqual([id]);
    await markRead(db, owner, id);
    await setStarred(db, owner, id, false);
    expect(await listConversations(db, owner, { filter: "unread" })).toEqual([]);
    expect(await listConversations(db, owner, { filter: "starred" })).toEqual([]);
  });
});

describe("internal comments", () => {
  it("adds a team-only note that never counts as unread", async () => {
    const id = await openConversation(db, owner, ada);
    await addInternalComment(db, owner, id, "  Called, left a voicemail.  ");
    const messages = await listMessages(db, owner, id);
    expect(messages.at(-1)).toMatchObject({ type: "TYPE_INTERNAL_COMMENT", body: "Called, left a voicemail.", status: "delivered", direction: "outbound" });
    expect(await getConversation(db, owner, id)).toMatchObject({ lastMessageBody: "Called, left a voicemail.", unreadCount: 0 });
    await expect(addInternalComment(db, owner, id, "   ")).rejects.toThrow(/Write a message/);
  });
});

describe("sending", () => {
  it("refuses plainly while no delivery service is connected, and saves nothing", async () => {
    const id = await openConversation(db, owner, ada);
    const before = (await listMessages(db, owner, id)).length;
    await expect(sendMessage(db, owner, id, { channel: "SMS", body: "Hi" })).rejects.toThrow(/Texting is not connected yet/);
    await expect(sendMessage(db, owner, id, { channel: "Email", subject: "Hi", body: "Hi" })).rejects.toThrow(/Email sending is not connected yet/);
    expect((await listMessages(db, owner, id)).length).toBe(before);
  });

  it("sends a text to the contact's number and records who sent it", async () => {
    outbox = [];
    const id = await openConversation(db, owner, ada);
    const result = await sendMessage(db, owner, id, { channel: "SMS", body: "Your quote is ready." }, senders);
    expect(result.status).toBe("sent");
    expect(outbox).toEqual([{ to: "+13125550100", from: "+13125550999", subject: null, body: "Your quote is ready." }]);
    const last = (await listMessages(db, owner, id)).at(-1);
    expect(last).toMatchObject({ type: "TYPE_SMS", direction: "outbound", status: "sent", to: "+13125550100", from: "+13125550999" });
    expect(last?.author).toBeTruthy();
  });

  it("sends an email, which needs a subject", async () => {
    outbox = [];
    const id = await openConversation(db, owner, ada);
    await expect(sendMessage(db, owner, id, { channel: "Email", body: "Hello" }, senders)).rejects.toThrow(/subject/);
    await sendMessage(db, owner, id, { channel: "Email", subject: "Your quote", body: "Hello" }, senders);
    expect(outbox).toEqual([{ to: "ada@example.test", from: "office@a.test", subject: "Your quote", body: "Hello" }]);
    expect((await listMessages(db, owner, id)).at(-1)).toMatchObject({ type: "TYPE_EMAIL", subject: "Your quote", status: "sent" });
  });

  it("keeps a failed attempt on the record with the reason", async () => {
    const id = await openConversation(db, owner, ada);
    const result = await sendMessage(db, owner, id, { channel: "SMS", body: "Hi" }, { SMS: fake("faketext", "+13125550999", true) });
    expect(result).toMatchObject({ status: "failed", error: "The carrier refused it" });
    expect((await listMessages(db, owner, id)).at(-1)).toMatchObject({ status: "failed", error: "The carrier refused it" });
  });

  it("will not send without a number or address, or an over-long text", async () => {
    const id = await openConversation(db, owner, bo);
    await expect(sendMessage(db, owner, id, { channel: "SMS", body: "Hi" }, senders)).rejects.toThrow(/no phone number/);
    await expect(sendMessage(db, owner, id, { channel: "Email", subject: "x", body: "Hi" }, senders)).rejects.toThrow(/no email address/);
    await expect(sendMessage(db, owner, id, { channel: "SMS", body: "x".repeat(1601) }, senders)).rejects.toThrow(/too long/);
  });

  it("never sends to a contact on do not disturb", async () => {
    outbox = [];
    const id = await openConversation(db, owner, ada);
    await setDnd(db, owner, ada, true);
    await expect(sendMessage(db, owner, id, { channel: "SMS", body: "Hi" }, senders)).rejects.toThrow(/do not disturb/);
    await expect(sendMessage(db, owner, id, { channel: "Email", subject: "x", body: "Hi" }, senders)).rejects.toThrow(/do not disturb/);
    expect(outbox).toEqual([]);
    await setDnd(db, owner, ada, false);
  });
});

describe("receiving", () => {
  const text = (body: string, id: string, from = "(312) 555-0100") =>
    receiveMessage(db, { locationId: s.locationA, channel: "SMS", from, to: "+13125550999", body, provider: "faketext", providerMessageId: id });

  it("files a reply under the right contact and counts it as unread", async () => {
    const id = await openConversation(db, owner, ada);
    await markRead(db, owner, id);
    const filed = await text("Sounds good, thanks!", "in-1");
    expect(filed).toMatchObject({ contactId: ada, conversationId: id, duplicate: false });
    expect(await getConversation(db, owner, id)).toMatchObject({ unreadCount: 1, lastMessageBody: "Sounds good, thanks!", lastMessageDirection: "inbound" });
    expect((await listConversations(db, owner))[0].id).toBe(id);
  });

  it("files the same message only once", async () => {
    const id = await openConversation(db, owner, ada);
    const again = await text("Sounds good, thanks!", "in-1");
    expect(again).toMatchObject({ duplicate: true, messageId: null });
    expect((await getConversation(db, owner, id))?.unreadCount).toBe(1);
  });

  it("creates a contact for a number it has never seen", async () => {
    const filed = await text("Do you do garage floors?", "in-2", "+18155550123");
    const thread = await getConversation(db, owner, filed.conversationId);
    expect(thread).toMatchObject({ phone: "+18155550123", contactName: "+18155550123", unreadCount: 1 });
    const again = await text("Hello?", "in-3", "815-555-0123");
    expect(again.contactId).toBe(filed.contactId);
  });

  it("stops texting someone who replies STOP, and resumes on START", async () => {
    outbox = [];
    const id = await openConversation(db, owner, ada);
    await text(" Stop. ", "in-4");
    expect((await getConversation(db, owner, id))?.blocked).toEqual(["SMS"]);
    await expect(sendMessage(db, owner, id, { channel: "SMS", body: "Hi" }, senders)).rejects.toThrow(/opted out of texts/);
    expect(outbox).toEqual([]);
    // Email is a separate permission.
    await sendMessage(db, owner, id, { channel: "Email", subject: "x", body: "Hi" }, senders);
    expect(outbox).toHaveLength(1);
    await text("please stop by tomorrow", "in-5");
    expect((await getConversation(db, owner, id))?.blocked).toEqual(["SMS"]);
    await text("START", "in-6");
    expect((await getConversation(db, owner, id))?.blocked).toEqual([]);
  });

  it("files an incoming email by address", async () => {
    const filed = await receiveMessage(db, {
      locationId: s.locationA, channel: "Email", from: "ADA@example.test", subject: "Re: Your quote", body: "Let's do it.",
      provider: "fakemail", providerMessageId: "mail-1",
    });
    expect(filed.contactId).toBe(ada);
    expect((await listMessages(db, owner, filed.conversationId)).at(-1)).toMatchObject({ type: "TYPE_EMAIL", subject: "Re: Your quote", direction: "inbound" });
  });

  it("refuses a sender it cannot read", async () => {
    await expect(text("hi", "in-7", "12")).rejects.toThrow(/phone number/);
  });

  it("records later delivery results", async () => {
    const id = await openConversation(db, owner, ada);
    await sendMessage(db, owner, id, { channel: "Email", subject: "Receipt", body: "Thanks" }, senders);
    expect(await updateDeliveryStatus(db, "fakemail", `fakemail-${nextId}`, "opened")).toBe(true);
    expect((await listMessages(db, owner, id)).at(-1)?.status).toBe("opened");
    expect(await updateDeliveryStatus(db, "fakemail", "unknown", "delivered")).toBe(false);
    await expect(updateDeliveryStatus(db, "fakemail", "x", "nonsense")).rejects.toThrow(ConversationError);
  });
});

describe("who can see and do what", () => {
  it("finds threads by name, number or message text", async () => {
    const names = async (search: string) => (await listConversations(db, owner, { search })).map((row) => row.contactName);
    expect(await names("lovelace")).toEqual(["Ada Lovelace"]);
    expect(await names("815 555")).toEqual(["+18155550123"]);
    expect(await names("50%")).toEqual([]);
  });

  it("shows another business nothing", async () => {
    const id = await openConversation(db, owner, ada);
    expect(await listConversations(db, outsider)).toEqual([]);
    expect(await getConversation(db, outsider, id)).toBeNull();
    expect(await getConversation(db, { userId: s.outsider, locationId: s.locationA }, id)).toBeNull();
    expect(await listMessages(db, { userId: s.outsider, locationId: s.locationA }, id)).toEqual([]);
    await expect(addInternalComment(db, { userId: s.outsider, locationId: s.locationA }, id, "x")).rejects.toThrow(/not found/);
  });

  it("shows a rep limited to their own contacts only those threads", async () => {
    const id = await openConversation(db, owner, ada);
    expect(await listConversations(db, rep)).toEqual([]);
    expect(await getConversation(db, rep, id)).toBeNull();
    await test.admin.query("update contacts set assigned_to = $2 where id = $1", [ada, s.rep]);
    expect((await listConversations(db, rep)).map((row) => row.id)).toEqual([id]);
    expect((await listMessages(db, rep, id)).length).toBeGreaterThan(3);
    await test.admin.query("update contacts set assigned_to = null where id = $1", [ada]);
  });

  it("lets nobody forge an incoming message, a sent one, or someone else's, or rewrite history", async () => {
    const id = await openConversation(db, owner, ada);
    const insert = (columns: string, values: string) =>
      test.as(s.owner, (client) =>
        client.query(
          `insert into messages (location_id, conversation_id, contact_id, message_type, body, ${columns})
           values ($1, $2, $3, 'TYPE_SMS', 'forged', ${values})`,
          [s.locationA, id, ada],
        ),
      );
    await expect(insert("direction, status, user_id", `'inbound', 'pending', '${s.owner}'`)).rejects.toThrow(/row-level security/);
    await expect(insert("direction, status, user_id", `'outbound', 'sent', '${s.owner}'`)).rejects.toThrow(/row-level security/);
    await expect(insert("direction, status, user_id", `'outbound', 'pending', '${s.rep}'`)).rejects.toThrow(/row-level security/);
    await expect(test.as(s.owner, (client) => client.query("update messages set body = 'edited'"))).rejects.toThrow(/permission denied/);
    await expect(test.as(s.owner, (client) => client.query("delete from messages"))).rejects.toThrow(/permission denied/);
    await expect(test.as(null, (client) => client.query("select 1 from messages"))).rejects.toThrow(/permission denied/);
  });

  it("will not file a message in another contact's thread", async () => {
    const id = await openConversation(db, owner, ada);
    await expect(
      test.admin.query(
        `insert into messages (location_id, conversation_id, contact_id, message_type, direction, body)
         values ($1, $2, $3, 'TYPE_SMS', 'inbound', 'x')`,
        [s.locationA, id, bo],
      ),
    ).rejects.toThrow(/does not belong/);
  });

  it("writes each message to the activity record", async () => {
    const events = await test.admin.query("select count(*)::int as n from events where type = 'MessageCreate' and location_id = $1", [s.locationA]);
    expect(events.rows[0].n).toBeGreaterThan(5);
  });
});
