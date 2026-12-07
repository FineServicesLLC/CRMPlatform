import type { PoolClient } from "pg";
import { isId, normalizePhone, type Actor } from "./contacts";
import type { Db } from "./db";
import { loadSenders, sendersFor } from "./message-services";

/**
 * Conversations: one thread per contact, holding every text, email and
 * internal comment.
 *
 * What a person does (read, star, comment, send) runs as that person, so row
 * level security decides which threads they can reach. What arrives from
 * outside (an incoming text, a delivery result) has no person behind it and
 * runs as the system, after the caller has proved where it came from.
 */

export class ConversationError extends Error {}

export type Channel = "SMS" | "Email";

const MESSAGE_TYPE: Record<Channel, string> = { SMS: "TYPE_SMS", Email: "TYPE_EMAIL" };
const INTERNAL = "TYPE_INTERNAL_COMMENT";
const SMS_LIMIT = 1600;
const BODY_LIMIT = 100_000;

/** The outside service that actually delivers a text or an email. */
export type Sender = {
  /** Short name stored with each message, e.g. "twilio". */
  provider: string;
  /** The business's own number or address the message leaves from. */
  from: string;
  send: (message: { to: string; from: string; subject: string | null; body: string }) => Promise<{ id: string }>;
};

export type Senders = Partial<Record<Channel, Sender>>;

/** A text written here and sent from the person's own phone. */
export const OWN_PHONE = "own_phone";

export type ConversationFilter = "all" | "unread" | "starred";

export type ConversationSummary = {
  id: string;
  contactId: string;
  contactName: string;
  phone: string | null;
  email: string | null;
  lastMessageBody: string | null;
  lastMessageType: string | null;
  lastMessageDirection: "inbound" | "outbound" | null;
  lastMessageAt: Date | null;
  unreadCount: number;
  starred: boolean;
};

export type Conversation = ConversationSummary & {
  dnd: boolean;
  /** Channels this contact has blocked, by do-not-disturb or by replying STOP. */
  blocked: Channel[];
};

export type Message = {
  id: string;
  type: string;
  direction: "inbound" | "outbound";
  status: string;
  body: string;
  subject: string | null;
  from: string | null;
  to: string | null;
  author: string | null;
  error: string | null;
  /** Which service carried it; "own_phone" when it left from the person's own phone. */
  provider: string | null;
  at: Date;
};

const SUMMARY = `
  v.id, v.contact_id, coalesce(c.name, c.email::text, c.phone, '(no name)') as contact_name,
  c.phone, c.email::text as email, v.last_message_body, v.last_message_type, v.last_message_direction,
  v.last_message_at, v.unread_count, v.starred, c.dnd, c.dnd_settings`;

type Row = Record<string, unknown>;

const blockedStatus = (setting: unknown) => {
  const status = (setting as { status?: unknown } | null)?.status;
  return status === "active" || status === "permanent";
};

function toSummary(row: Row): Conversation {
  const settings = (row.dnd_settings ?? {}) as Record<string, unknown>;
  const dnd = row.dnd as boolean;
  return {
    id: row.id as string,
    contactId: row.contact_id as string,
    contactName: row.contact_name as string,
    phone: row.phone as string | null,
    email: row.email as string | null,
    lastMessageBody: row.last_message_body as string | null,
    lastMessageType: row.last_message_type as string | null,
    lastMessageDirection: row.last_message_direction as "inbound" | "outbound" | null,
    lastMessageAt: row.last_message_at as Date | null,
    unreadCount: row.unread_count as number,
    starred: row.starred as boolean,
    dnd,
    blocked: (["SMS", "Email"] as const).filter((channel) => dnd || blockedStatus(settings[channel])),
  };
}

const escapeLike = (value: string) => value.replace(/[\\%_]/g, "\\$&");

/** The inbox list, newest activity first. */
export async function listConversations(
  db: Db,
  actor: Actor,
  options: { filter?: ConversationFilter; search?: string; limit?: number } = {},
): Promise<ConversationSummary[]> {
  const where = ["v.location_id = $1", "v.deleted_at is null", "c.deleted_at is null"];
  const params: unknown[] = [actor.locationId];
  if (options.filter === "unread") where.push("v.unread_count > 0");
  if (options.filter === "starred") where.push("v.starred");
  const search = options.search?.trim();
  if (search) {
    params.push(`%${escapeLike(search)}%`);
    const digits = search.replace(/\D/g, "");
    let phone = "";
    if (digits.length >= 3) {
      params.push(`%${digits}%`);
      phone = ` or c.phone like $${params.length}`;
    }
    where.push(`(c.name ilike $2 or c.email::text ilike $2 or v.last_message_body ilike $2${phone})`);
  }
  params.push(Math.min(Math.max(options.limit ?? 100, 1), 200));
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select ${SUMMARY}
         from conversations v join contacts c on c.id = v.contact_id
        where ${where.join(" and ")}
        order by v.last_message_at desc nulls last, v.date_added desc, v.id
        limit $${params.length}`,
      params,
    );
    return result.rows.map(toSummary);
  });
}

/** How many threads have something unread, for the badge. */
export async function countUnread(db: Db, actor: Actor): Promise<number> {
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select count(*)::int as n from conversations v join contacts c on c.id = v.contact_id
        where v.location_id = $1 and v.deleted_at is null and c.deleted_at is null and v.unread_count > 0`,
      [actor.locationId],
    );
    return result.rows[0].n as number;
  });
}

async function findConversation(client: PoolClient, actor: Actor, id: string): Promise<Conversation | null> {
  if (!isId(id)) return null;
  const result = await client.query(
    `select ${SUMMARY}
       from conversations v join contacts c on c.id = v.contact_id
      where v.id = $1 and v.location_id = $2 and v.deleted_at is null and c.deleted_at is null`,
    [id, actor.locationId],
  );
  return result.rows[0] ? toSummary(result.rows[0]) : null;
}

export async function getConversation(db: Db, actor: Actor, id: string): Promise<Conversation | null> {
  return db.withUser(actor.userId, (client) => findConversation(client, actor, id));
}

/** A thread's messages, oldest first. Only the latest `limit` are returned. */
export async function listMessages(
  db: Db,
  actor: Actor,
  conversationId: string,
  limit = 200,
  only?: Channel,
): Promise<Message[]> {
  if (!isId(conversationId)) return [];
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select m.id, m.message_type, m.direction, m.status, m.body, m.subject, m.from_address, m.to_address,
              coalesce(nullif(u.name, ''), u.email::text) as author, m.error, m.provider, m.date_added
         from messages m left join users u on u.id = m.user_id
        where m.conversation_id = $1 and m.location_id = $2 and ($4::text is null or m.message_type = $4)
        order by m.date_added desc, m.id desc
        limit $3`,
      [conversationId, actor.locationId, Math.min(Math.max(limit, 1), 500), only ? MESSAGE_TYPE[only] : null],
    );
    return result.rows.reverse().map((row) => ({
      id: row.id,
      type: row.message_type,
      direction: row.direction,
      status: row.status,
      body: row.body,
      subject: row.subject,
      from: row.from_address,
      to: row.to_address,
      author: row.author,
      error: row.error,
      provider: row.provider,
      at: row.date_added,
    }));
  });
}

async function ensureConversation(client: PoolClient, locationId: string, contactId: string): Promise<string> {
  const result = await client.query(
    `insert into conversations (location_id, contact_id) values ($1, $2)
     on conflict (location_id, contact_id) do update set deleted_at = null, inbox = true
     returning id`,
    [locationId, contactId],
  );
  return result.rows[0].id as string;
}

/** Finds the contact's thread, starting an empty one if there is none yet. */
export async function openConversation(db: Db, actor: Actor, contactId: string): Promise<string> {
  if (!isId(contactId)) throw new ConversationError("That contact was not found.");
  return db.withUser(actor.userId, async (client) => {
    const contact = await client.query(
      "select 1 from contacts where id = $1 and location_id = $2 and deleted_at is null",
      [contactId, actor.locationId],
    );
    if (!contact.rowCount) throw new ConversationError("That contact was not found.");
    return ensureConversation(client, actor.locationId, contactId);
  });
}

async function setOnThread(db: Db, actor: Actor, id: string, sql: string, params: unknown[] = []): Promise<void> {
  if (!isId(id)) throw new ConversationError("That conversation was not found.");
  await db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `update conversations set ${sql} where id = $1 and location_id = $2 and deleted_at is null`,
      [id, actor.locationId, ...params],
    );
    if (!result.rowCount) throw new ConversationError("That conversation was not found.");
  });
}

export const markRead = (db: Db, actor: Actor, id: string) => setOnThread(db, actor, id, "unread_count = 0");
export const markUnread = (db: Db, actor: Actor, id: string) =>
  setOnThread(db, actor, id, "unread_count = greatest(unread_count, 1)");
export const setStarred = (db: Db, actor: Actor, id: string, starred: boolean) =>
  setOnThread(db, actor, id, "starred = $3", [starred]);

function cleanBody(raw: string, limit: number): string {
  const body = raw.replace(/\r\n/g, "\n").trim();
  if (!body) throw new ConversationError("Write a message first.");
  if (body.length > limit) throw new ConversationError(`That is too long. The limit is ${limit.toLocaleString("en-US")} characters.`);
  return body;
}

/** A note to the team inside the thread. The contact never sees it. */
export async function addInternalComment(db: Db, actor: Actor, conversationId: string, rawBody: string): Promise<string> {
  const body = cleanBody(rawBody, BODY_LIMIT);
  return db.withUser(actor.userId, async (client) => {
    const thread = await findConversation(client, actor, conversationId);
    if (!thread) throw new ConversationError("That conversation was not found.");
    const result = await client.query(
      `insert into messages (location_id, conversation_id, contact_id, message_type, direction, status, body, user_id)
       values ($1, $2, $3, $4, 'outbound', 'delivered', $5, $6) returning id`,
      [actor.locationId, thread.id, thread.contactId, INTERNAL, body, actor.userId],
    );
    return result.rows[0].id as string;
  });
}

export type Outgoing = { channel: Channel; body: string; subject?: string };

/**
 * Sends a text or an email to the thread's contact.
 *
 * The message is saved as "pending" before anything leaves, so a crash in
 * the middle can never lose the record of an attempt; the delivery service's
 * answer then marks it "sent" or "failed".
 */
export async function sendMessage(
  db: Db,
  actor: Actor,
  conversationId: string,
  input: Outgoing,
  given?: Senders,
): Promise<{ id: string; status: "sent" | "failed"; error?: string }> {
  const { channel } = input;
  if (channel !== "SMS" && channel !== "Email") throw new ConversationError("Choose text or email.");
  const body = cleanBody(input.body, channel === "SMS" ? SMS_LIMIT : BODY_LIMIT);
  const subject = channel === "Email" ? (input.subject ?? "").trim().slice(0, 300) : "";
  if (channel === "Email" && !subject) throw new ConversationError("Give the email a subject.");

  const senders = given ?? (await sendersFor(db, actor.locationId));
  const sender = senders[channel];
  if (!sender) {
    throw new ConversationError(
      channel === "SMS"
        ? "Texting is not connected yet, so nothing was sent."
        : "Email sending is not connected yet, so nothing was sent.",
    );
  }

  const saved = await db.withUser(actor.userId, async (client) => {
    const thread = await findConversation(client, actor, conversationId);
    if (!thread) throw new ConversationError("That conversation was not found.");
    if (thread.blocked.includes(channel)) {
      throw new ConversationError(
        thread.dnd
          ? "This contact is on do not disturb, so nothing was sent."
          : `This contact has opted out of ${channel === "SMS" ? "texts" : "emails"}, so nothing was sent.`,
      );
    }
    const to = channel === "SMS" ? thread.phone : thread.email;
    if (!to) {
      throw new ConversationError(
        channel === "SMS" ? "This contact has no phone number." : "This contact has no email address.",
      );
    }
    const result = await client.query(
      `insert into messages
         (location_id, conversation_id, contact_id, message_type, direction, status, body, subject,
          from_address, to_address, user_id)
       values ($1, $2, $3, $4, 'outbound', 'pending', $5, $6, $7, $8, $9) returning id`,
      [actor.locationId, thread.id, thread.contactId, MESSAGE_TYPE[channel], body, subject || null, sender.from, to, actor.userId],
    );
    return { id: result.rows[0].id as string, to };
  });

  try {
    const sent = await sender.send({ to: saved.to, from: sender.from, subject: subject || null, body });
    await db.asSystem((client) =>
      client.query("update messages set status = 'sent', provider = $2, provider_message_id = $3 where id = $1", [
        saved.id,
        sender.provider,
        sent.id,
      ]),
    );
    return { id: saved.id, status: "sent" };
  } catch (error) {
    const reason = (error instanceof Error ? error.message : String(error)).slice(0, 500);
    await db.asSystem((client) =>
      client.query("update messages set status = 'failed', provider = $2, error = $3 where id = $1", [
        saved.id,
        sender.provider,
        reason,
      ]),
    );
    return { id: saved.id, status: "failed", error: reason };
  }
}

/**
 * Keeps a record of a text the person is sending from their own phone. The
 * app only hands the words to the phone's texting app, so the record says
 * exactly that and never claims a delivery it cannot see.
 */
export async function logPhoneText(db: Db, actor: Actor, conversationId: string, rawBody: string): Promise<{ id: string; to: string }> {
  const body = cleanBody(rawBody, SMS_LIMIT);
  const saved = await db.withUser(actor.userId, async (client) => {
    const thread = await findConversation(client, actor, conversationId);
    if (!thread) throw new ConversationError("That conversation was not found.");
    if (thread.blocked.includes("SMS")) {
      throw new ConversationError(
        thread.dnd ? "This contact is on do not disturb." : "This contact has opted out of texts.",
      );
    }
    if (!thread.phone) throw new ConversationError("This contact has no phone number.");
    const result = await client.query(
      `insert into messages
         (location_id, conversation_id, contact_id, message_type, direction, status, body, to_address, user_id)
       values ($1, $2, $3, 'TYPE_SMS', 'outbound', 'pending', $4, $5, $6) returning id`,
      [actor.locationId, thread.id, thread.contactId, body, thread.phone, actor.userId],
    );
    return { id: result.rows[0].id as string, to: thread.phone };
  });
  // People may only add a message as "pending"; the system marks where it went.
  await db.asSystem((client) =>
    client.query("update messages set status = 'sent', provider = $2 where id = $1", [saved.id, OWN_PHONE]),
  );
  return saved;
}

/**
 * Sends a text or an email on the business's behalf with no person behind it,
 * for a workflow step. Runs on the caller's connection, which must already be
 * the system's. Returns one line saying what happened.
 */
export async function sendFromSystem(
  client: PoolClient,
  target: { locationId: string; contactId: string },
  input: Outgoing,
  given?: Senders,
): Promise<string> {
  const { channel } = input;
  const noun = channel === "SMS" ? "text" : "email";
  const sender = (given ?? (await loadSenders(client, target.locationId)))[channel];
  if (!sender) return channel === "SMS" ? "Not sent: texting is not connected yet" : "Not sent: email sending is not connected yet";
  const body = input.body.replace(/\r\n/g, "\n").trim().slice(0, channel === "SMS" ? SMS_LIMIT : BODY_LIMIT);
  const subject = channel === "Email" ? (input.subject ?? "").trim().slice(0, 300) : "";
  if (!body || (channel === "Email" && !subject)) return `Not sent: the ${noun} was empty`;

  const found = await client.query(
    "select phone, email::text as email, dnd, dnd_settings from contacts where id = $1 and location_id = $2 and deleted_at is null",
    [target.contactId, target.locationId],
  );
  const contact = found.rows[0];
  if (!contact) return "Not sent: the contact no longer exists";
  if (contact.dnd || blockedStatus((contact.dnd_settings ?? {})[channel])) return `Not sent: this contact has opted out of ${noun}s`;
  const to = (channel === "SMS" ? contact.phone : contact.email) as string | null;
  if (!to) return channel === "SMS" ? "Not sent: this contact has no phone number" : "Not sent: this contact has no email address";

  const conversationId = await ensureConversation(client, target.locationId, target.contactId);
  const saved = await client.query(
    `insert into messages
       (location_id, conversation_id, contact_id, message_type, direction, status, body, subject,
        from_address, to_address, source, provider)
     values ($1, $2, $3, $4, 'outbound', 'pending', $5, $6, $7, $8, 'workflow', $9) returning id`,
    [target.locationId, conversationId, target.contactId, MESSAGE_TYPE[channel], body, subject || null, sender.from, to, sender.provider],
  );
  const id = saved.rows[0].id as string;
  let receipt: string;
  try {
    receipt = (await sender.send({ to, from: sender.from, subject: subject || null, body })).id;
  } catch (error) {
    const reason = (error instanceof Error ? error.message : String(error)).slice(0, 500);
    await client.query("update messages set status = 'failed', error = $2 where id = $1", [id, reason]);
    return `Not sent: ${reason}`;
  }
  await client.query("update messages set status = 'sent', provider_message_id = $2 where id = $1", [id, receipt]);
  return channel === "SMS" ? "Sent a text" : "Sent an email";
}

// ------------------------------------------------------------ from outside

// The words US carriers treat as "stop texting me" and "start again".
const STOP_WORDS = new Set(["stop", "stopall", "unsubscribe", "cancel", "end", "quit"]);
const START_WORDS = new Set(["start", "unstop"]);

export type Incoming = {
  locationId: string;
  channel: Channel;
  /** The contact's phone number or email address. */
  from: string;
  /** The business's number or address it was sent to. */
  to?: string;
  body: string;
  subject?: string;
  provider: string;
  providerMessageId: string;
  receivedAt?: Date;
};

/**
 * Files an incoming text or email under the right contact, creating the
 * contact when the sender is new. The same message delivered twice is filed
 * once. The caller must already have checked that the notice is genuine.
 */
export async function receiveMessage(
  db: Db,
  incoming: Incoming,
): Promise<{ messageId: string | null; contactId: string; conversationId: string; duplicate: boolean }> {
  const { channel } = incoming;
  const phone = channel === "SMS" ? normalizePhone(incoming.from) : null;
  const email = channel === "Email" ? incoming.from.trim().toLowerCase() : null;
  if (channel === "SMS" && !phone) throw new ConversationError("The sender's phone number could not be read.");
  if (channel === "Email" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email ?? "")) {
    throw new ConversationError("The sender's email address could not be read.");
  }
  if (!incoming.provider || !incoming.providerMessageId) throw new ConversationError("The message has no id.");

  return db.asSystem(async (client) => {
    // One sender at a time, so two messages from a new person make one contact.
    await client.query("select pg_advisory_xact_lock(hashtext($1))", [`inbound:${incoming.locationId}:${phone ?? email}`]);

    const known = await client.query(
      `select id from contacts
        where location_id = $1 and deleted_at is null and ${phone ? "phone = $2" : "email = $2"}
        order by date_added, id limit 1`,
      [incoming.locationId, phone ?? email],
    );
    let contactId = known.rows[0]?.id as string | undefined;
    if (!contactId) {
      const created = await client.query(
        `insert into contacts (location_id, phone, email, source) values ($1, $2, $3, $4) returning id`,
        [incoming.locationId, phone, email, channel === "SMS" ? "Incoming text" : "Incoming email"],
      );
      contactId = created.rows[0].id as string;
    }
    const conversationId = await ensureConversation(client, incoming.locationId, contactId);

    const body = incoming.body.replace(/\r\n/g, "\n").slice(0, BODY_LIMIT);
    const inserted = await client.query(
      `insert into messages
         (location_id, conversation_id, contact_id, message_type, direction, status, body, subject,
          from_address, to_address, source, provider, provider_message_id, date_added)
       values ($1, $2, $3, $4, 'inbound', 'delivered', $5, $6, $7, $8, 'api', $9, $10, coalesce($11, now()))
       on conflict (provider, provider_message_id) do nothing
       returning id`,
      [
        incoming.locationId, conversationId, contactId, MESSAGE_TYPE[channel], body,
        incoming.subject?.trim().slice(0, 300) || null, phone ?? email, incoming.to ?? null,
        incoming.provider, incoming.providerMessageId, incoming.receivedAt ?? null,
      ],
    );
    const messageId = (inserted.rows[0]?.id as string | undefined) ?? null;

    if (messageId && channel === "SMS") {
      const word = body.trim().toLowerCase().replace(/[^a-z]/g, "");
      const change = STOP_WORDS.has(word) ? "active" : START_WORDS.has(word) ? "inactive" : null;
      if (change) {
        await client.query(
          `update contacts set dnd_settings = jsonb_set(coalesce(dnd_settings, '{}'), '{SMS}', $2::jsonb) where id = $1`,
          [contactId, JSON.stringify({ status: change, message: `Replied ${word.toUpperCase()} by text` })],
        );
      }
    }
    return { messageId, contactId, conversationId, duplicate: !messageId };
  });
}

const DELIVERY_STATUSES = new Set(["queued", "sent", "delivered", "undelivered", "failed", "opened", "clicked", "read", "opt_out"]);

/** Records what the delivery service later says happened to a message. */
export async function updateDeliveryStatus(
  db: Db,
  provider: string,
  providerMessageId: string,
  status: string,
  error?: string,
): Promise<boolean> {
  if (!DELIVERY_STATUSES.has(status)) throw new ConversationError("That is not a delivery status.");
  return db.asSystem(async (client) => {
    const result = await client.query(
      `update messages set status = $3, error = $4
        where provider = $1 and provider_message_id = $2 and direction = 'outbound'`,
      [provider, providerMessageId, status, error?.slice(0, 500) ?? null],
    );
    return Boolean(result.rowCount);
  });
}
