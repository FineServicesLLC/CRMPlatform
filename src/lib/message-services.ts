import { loadMailbox, mailboxSender } from "./mailboxes";
import { createHmac, timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";
import type { Actor } from "./contacts";
import type { Sender, Senders } from "./conversations";
import type { Db } from "./db";

/**
 * The outside services that carry messages: Quo for texts, Resend for email.
 *
 * Each business connects its own accounts in Settings. Their keys are kept in
 * a table no signed-in user can read; they are only ever used here, on the
 * server, and never sent to a browser.
 */

export class ServiceError extends Error {}

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

const QUO = "https://api.quo.com";
const QUO_VERSION = "2026-03-30";
const RESEND = "https://api.resend.com";
const QUO_EVENTS = ["message.received", "message.delivered", "message.failed", "message.undelivered"];

type QuoNumber = { id: string; number: string; name: string };

type Stored = {
  quo_api_key: string | null;
  quo_numbers: QuoNumber[];
  quo_phone_number_id: string | null;
  quo_phone_number: string | null;
  quo_webhook_id: string | null;
  quo_webhook_key: string | null;
  resend_api_key: string | null;
  email_from: string | null;
  email_reply_to: string | null;
};

const COLUMNS =
  "quo_api_key, quo_numbers, quo_phone_number_id, quo_phone_number, quo_webhook_id, quo_webhook_key, resend_api_key, email_from, email_reply_to";

async function load(client: PoolClient, locationId: string): Promise<Stored | null> {
  const row = await client.query(`select ${COLUMNS} from message_services where location_id = $1`, [locationId]);
  return (row.rows[0] as Stored | undefined) ?? null;
}

async function requireAdmin(client: PoolClient, actor: Actor): Promise<void> {
  const row = await client.query(
    "select 1 from location_users where location_id = $1 and user_id = $2 and role = 'admin'",
    [actor.locationId, actor.userId],
  );
  if (!row.rowCount) throw new ServiceError("Only an admin can change texting and email.");
}

const adminLoad = (db: Db, actor: Actor) =>
  db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    return load(client, actor.locationId);
  });

// -------------------------------------------------------------------- Quo

const quoHeaders = (key: string) => ({
  authorization: key,
  "quo-api-version": QUO_VERSION,
  "content-type": "application/json",
});

/** Quo's own explanation of a refusal, in a sentence a person can act on. */
async function quoProblem(response: Response): Promise<string> {
  let title = "";
  let message = "";
  try {
    const body = (await response.json()) as { title?: unknown; message?: unknown };
    title = typeof body.title === "string" ? body.title : "";
    message = typeof body.message === "string" ? body.message : "";
  } catch {
    // No readable body: the status alone will have to do.
  }
  if (response.status === 401) return "Quo did not accept that API key.";
  if (response.status === 402) return "Your Quo account is out of prepaid texting credits. Add credits in Quo, under billing.";
  if (/A2P/i.test(title) && /Not Approved/i.test(title)) {
    return "Quo has not finished your US carrier registration yet, so texts cannot go out.";
  }
  if (/Opted Out/i.test(title)) return "This person has opted out of texts from your number.";
  return (message || title || `Quo answered with an error (${response.status}).`).slice(0, 300);
}

async function listQuoNumbers(key: string, fetcher: Fetcher): Promise<QuoNumber[]> {
  const response = await fetcher(`${QUO}/phone-numbers?limit=50`, { headers: quoHeaders(key) });
  if (!response.ok) throw new ServiceError(await quoProblem(response));
  const body = (await response.json()) as { data?: unknown };
  const rows = Array.isArray(body.data) ? (body.data as Record<string, unknown>[]) : [];
  return rows
    .filter((row) => typeof row.id === "string" && /^PN/.test(row.id) && typeof row.phoneNumber === "string")
    .map((row) => ({
      id: row.id as string,
      number: row.phoneNumber as string,
      name: typeof row.name === "string" ? row.name.slice(0, 80) : "",
    }));
}

function quoSender(key: string, numberId: string, number: string, fetcher: Fetcher): Sender {
  return {
    provider: "quo",
    from: number,
    send: async ({ to, body }) => {
      const response = await fetcher(`${QUO}/messages`, {
        method: "POST",
        headers: quoHeaders(key),
        body: JSON.stringify({ content: body, from: numberId, to: [to] }),
      });
      if (!response.ok) throw new Error(await quoProblem(response));
      const sent = (await response.json()) as { data?: { id?: unknown } };
      if (typeof sent.data?.id !== "string") throw new Error("Quo accepted the text but gave no receipt.");
      return { id: sent.data.id };
    },
  };
}

/**
 * Saves the Quo API key after proving it works by reading the account's
 * numbers. With one number it is connected straight away; with several the
 * person picks one next.
 */
export async function saveQuoKey(db: Db, actor: Actor, rawKey: string, fetcher: Fetcher, siteBase: string): Promise<void> {
  const key = rawKey.trim();
  if (key.length < 10 || key.length > 300 || /\s/.test(key)) {
    throw new ServiceError("Paste the API key from Quo: Settings, then API.");
  }
  await db.asSystem((client) => requireAdmin(client, actor));
  const numbers = await listQuoNumbers(key, fetcher);
  if (numbers.length === 0) throw new ServiceError("That key works, but the Quo account has no phone number to text from.");
  await db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    await client.query(
      `insert into message_services (location_id, quo_api_key, quo_numbers) values ($1, $2, $3::jsonb)
       on conflict (location_id) do update set quo_api_key = excluded.quo_api_key, quo_numbers = excluded.quo_numbers`,
      [actor.locationId, key, JSON.stringify(numbers)],
    );
  });
  if (numbers.length === 1) await chooseQuoNumber(db, actor, numbers[0].id, fetcher, siteBase);
}

/**
 * Picks the number texts leave from and tells Quo to report incoming texts
 * and delivery results for it to this site.
 */
export async function chooseQuoNumber(db: Db, actor: Actor, numberId: string, fetcher: Fetcher, siteBase: string): Promise<void> {
  const stored = await adminLoad(db, actor);
  const number = stored?.quo_numbers.find((item) => item.id === numberId);
  if (!stored?.quo_api_key || !number) throw new ServiceError("Save your Quo API key first, then pick a number.");
  if (!/^https:\/\//.test(siteBase)) throw new ServiceError("This site's address is not set, so Quo cannot be told where to send replies.");
  const key = stored.quo_api_key;

  // The old listener, if any, is removed so each text is reported once.
  if (stored.quo_webhook_id) {
    await fetcher(`${QUO}/webhooks/${encodeURIComponent(stored.quo_webhook_id)}`, { method: "DELETE", headers: quoHeaders(key) }).catch(() => null);
  }
  const response = await fetcher(`${QUO}/webhooks`, {
    method: "POST",
    headers: quoHeaders(key),
    body: JSON.stringify({ url: `${siteBase}/api/quo/webhook`, events: QUO_EVENTS, resourceIds: [number.id], label: "Pipeline HQ" }),
  });
  if (!response.ok) throw new ServiceError(await quoProblem(response));
  const made = (await response.json()) as { data?: { id?: unknown; key?: unknown } };
  if (typeof made.data?.id !== "string" || typeof made.data.key !== "string") {
    throw new ServiceError("Quo did not confirm the connection. Try again in a minute.");
  }
  const webhook = { id: made.data.id, key: made.data.key };
  try {
    await db.asSystem(async (client) => {
      await requireAdmin(client, actor);
      await client.query(
        `update message_services
            set quo_phone_number_id = $2, quo_phone_number = $3, quo_webhook_id = $4, quo_webhook_key = $5
          where location_id = $1`,
        [actor.locationId, number.id, number.number, webhook.id, webhook.key],
      );
    });
  } catch (error) {
    if ((error as { code?: string }).code === "23505") {
      throw new ServiceError("That Quo number is already connected to another business here.");
    }
    throw error;
  }
}

export async function disconnectQuo(db: Db, actor: Actor, fetcher: Fetcher): Promise<void> {
  const stored = await adminLoad(db, actor);
  if (stored?.quo_api_key && stored.quo_webhook_id) {
    await fetcher(`${QUO}/webhooks/${encodeURIComponent(stored.quo_webhook_id)}`, {
      method: "DELETE",
      headers: quoHeaders(stored.quo_api_key),
    }).catch(() => null);
  }
  await db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    await client.query(
      `update message_services
          set quo_api_key = null, quo_numbers = '[]', quo_phone_number_id = null, quo_phone_number = null,
              quo_webhook_id = null, quo_webhook_key = null
        where location_id = $1`,
      [actor.locationId],
    );
  });
}

/**
 * True when a webhook really came from Quo: the id, time and exact body were
 * signed with the key Quo gave when the listener was made.
 */
export function quoSignatureMatches(
  key: string,
  headers: { id: string | null; timestamp: string | null; signature: string | null },
  rawBody: string,
  now = new Date(),
): boolean {
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature || !/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(now.getTime() / 1000 - Number(timestamp)) > 300) return false;
  const secret = Buffer.from(key.replace(/^whsec_/, ""), "base64");
  if (secret.length === 0) return false;
  const expected = createHmac("sha256", secret).update(`${id}.${timestamp}.${rawBody}`, "utf8").digest();
  return signature.split(/\s+/).some((entry) => {
    const [version, value] = entry.split(",");
    if (version !== "v1" || !value) return false;
    const given = Buffer.from(value, "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

/** Which business a Quo number belongs to, and the key its webhooks are signed with. */
export async function quoListener(db: Db, phoneNumberId: string): Promise<{ locationId: string; key: string } | null> {
  if (!/^PN[\w-]{1,60}$/.test(phoneNumberId)) return null;
  return db.asSystem(async (client) => {
    const row = await client.query(
      "select location_id, quo_webhook_key from message_services where quo_phone_number_id = $1 and quo_webhook_key is not null",
      [phoneNumberId],
    );
    return row.rows[0] ? { locationId: row.rows[0].location_id as string, key: row.rows[0].quo_webhook_key as string } : null;
  });
}

// ------------------------------------------------------------------ Resend

const ADDRESS = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

/** "Fine Services <office@example.com>" or a bare address. */
function cleanFrom(raw: string): string {
  const value = raw.trim().replace(/\s+/g, " ");
  const named = /^([^<>"]{1,80})<([^<>]+)>$/.exec(value);
  const address = (named ? named[2] : value).trim().toLowerCase();
  if (!ADDRESS.test(address) || address.length > 200) {
    throw new ServiceError("The \"from\" address should look like office@yourbusiness.com.");
  }
  const name = named?.[1].trim();
  return name ? `${name} <${address}>` : address;
}

async function resendProblem(response: Response): Promise<string> {
  let message = "";
  let name = "";
  try {
    const body = (await response.json()) as { message?: unknown; name?: unknown };
    message = typeof body.message === "string" ? body.message : "";
    name = typeof body.name === "string" ? body.name : "";
  } catch {
    // No readable body.
  }
  if (response.status === 401 || /api_key/i.test(name)) return "Resend did not accept that API key.";
  if (/daily_quota/i.test(name)) return "Today's free email limit (100 a day) is used up. It resets this evening (midnight UTC).";
  if (/monthly_quota/i.test(name)) return "This month's free email limit (3,000) is used up.";
  return (message || `Resend answered with an error (${response.status}).`).slice(0, 300);
}

function resendSender(key: string, from: string, replyTo: string | null, fetcher: Fetcher): Sender {
  return {
    provider: "resend",
    from,
    send: async ({ to, subject, body }) => {
      const response = await fetcher(`${RESEND}/emails`, {
        method: "POST",
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ from, to: [to], subject: subject ?? "", text: body, ...(replyTo ? { reply_to: replyTo } : {}) }),
      });
      if (!response.ok) throw new Error(await resendProblem(response));
      const sent = (await response.json()) as { id?: unknown };
      if (typeof sent.id !== "string") throw new Error("Resend accepted the email but gave no receipt.");
      return { id: sent.id };
    },
  };
}

export type EmailInput = { apiKey: string; from: string; replyTo: string };

/** Saves the Resend key and the address emails leave from. A blank key keeps the saved one. */
export async function saveEmail(db: Db, actor: Actor, input: EmailInput): Promise<void> {
  const existing = await adminLoad(db, actor);
  const key = input.apiKey.trim() || existing?.resend_api_key || "";
  if (key.length < 10 || key.length > 300 || /\s/.test(key)) {
    throw new ServiceError("Paste the API key from Resend: API Keys, then Create API key.");
  }
  const from = cleanFrom(input.from);
  const replyTo = input.replyTo.trim().toLowerCase() || null;
  if (replyTo && !ADDRESS.test(replyTo)) throw new ServiceError("The reply address should look like you@yourbusiness.com.");
  await db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    await client.query(
      `insert into message_services (location_id, resend_api_key, email_from, email_reply_to) values ($1, $2, $3, $4)
       on conflict (location_id) do update set
         resend_api_key = excluded.resend_api_key, email_from = excluded.email_from, email_reply_to = excluded.email_reply_to`,
      [actor.locationId, key, from, replyTo],
    );
  });
}

export async function disconnectEmail(db: Db, actor: Actor): Promise<void> {
  await db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    await client.query(
      "update message_services set resend_api_key = null, email_from = null, email_reply_to = null where location_id = $1",
      [actor.locationId],
    );
  });
}

/** Sends one plain email to prove the connection works. Returns Resend's receipt id. */
export async function sendTestEmail(db: Db, actor: Actor, to: string, fetcher: Fetcher): Promise<string> {
  const stored = await adminLoad(db, actor);
  if (!stored?.resend_api_key || !stored.email_from) throw new ServiceError("Save your Resend key and from address first.");
  if (!ADDRESS.test(to)) throw new ServiceError("Your own sign-in has no email address to test with.");
  try {
    const sent = await resendSender(stored.resend_api_key, stored.email_from, stored.email_reply_to, fetcher).send({
      to,
      from: stored.email_from,
      subject: "Test email from Pipeline HQ",
      body: "If you are reading this, email sending is connected and working.",
    });
    return sent.id;
  } catch (error) {
    throw new ServiceError(error instanceof Error ? error.message : "The test email could not be sent.");
  }
}

// ------------------------------------------------------------- for the app

const defaultFetcher: Fetcher = (url, init) => fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(8000) });

function toSenders(stored: Stored | null, fetcher: Fetcher): Senders {
  const senders: Senders = {};
  if (stored?.quo_api_key && stored.quo_phone_number_id && stored.quo_phone_number) {
    senders.SMS = quoSender(stored.quo_api_key, stored.quo_phone_number_id, stored.quo_phone_number, fetcher);
  }
  if (stored?.resend_api_key && stored.email_from) {
    senders.Email = resendSender(stored.resend_api_key, stored.email_from, stored.email_reply_to, fetcher);
  }
  return senders;
}

/**
 * The services a business has connected, ready to send with. Email goes out
 * through the owner's own mailbox when one is connected; the sending service
 * is only the backup.
 */
export async function loadSenders(
  client: PoolClient,
  locationId: string,
  fetcher: Fetcher = defaultFetcher,
  env: Record<string, string | undefined> = process.env,
): Promise<Senders> {
  const senders = toSenders(await load(client, locationId), fetcher);
  const mailbox = await loadMailbox(client, locationId, fetcher, env);
  if (mailbox) {
    const business = await client.query("select name from locations where id = $1", [locationId]);
    senders.Email = mailboxSender(mailbox, (business.rows[0]?.name as string | undefined) ?? "");
  }
  return senders;
}

export const sendersFor = (
  db: Db,
  locationId: string,
  fetcher: Fetcher = defaultFetcher,
  env: Record<string, string | undefined> = process.env,
): Promise<Senders> => db.asSystem((client) => loadSenders(client, locationId, fetcher, env));

export type ChannelsOn = { sms: boolean; email: boolean };

/** Whether texting and email are connected, for any member's screens. No secrets. */
export async function channelsOn(
  db: Db,
  locationId: string,
  env: Record<string, string | undefined> = process.env,
): Promise<ChannelsOn> {
  return db.asSystem(async (client) => {
    const stored = await load(client, locationId);
    const mailbox = await loadMailbox(client, locationId, defaultFetcher, env);
    return {
      sms: Boolean(stored?.quo_api_key && stored.quo_phone_number_id),
      email: Boolean(mailbox || (stored?.resend_api_key && stored.email_from)),
    };
  });
}

export type ServiceSettings = {
  quo: { keySaved: boolean; number: string | null; choices: QuoNumber[] };
  email: { keySaved: boolean; from: string; replyTo: string };
};

/** What the settings screen shows. Never includes a key. */
export async function getServiceSettings(db: Db, actor: Actor): Promise<ServiceSettings> {
  const stored = await adminLoad(db, actor);
  return {
    quo: {
      keySaved: Boolean(stored?.quo_api_key),
      number: stored?.quo_phone_number_id ? stored.quo_phone_number : null,
      choices: stored?.quo_numbers ?? [],
    },
    email: {
      keySaved: Boolean(stored?.resend_api_key),
      from: stored?.email_from ?? "",
      replyTo: stored?.email_reply_to ?? "",
    },
  };
}
