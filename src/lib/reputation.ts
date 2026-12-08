import { randomBytes } from "node:crypto";
import type { PoolClient } from "pg";
import { isId, type Actor } from "./contacts";
import { sendFromSystem, type Channel, type Senders } from "./conversations";
import type { Db } from "./db";
import { fillBlanks } from "./blanks";

/**
 * Reputation: ask a customer for a review by text or email, and see who
 * tapped the link.
 *
 * The business saves one review link (usually its Google review link). Each
 * request carries its own short link on this site, which counts the tap and
 * then passes the customer straight on to the review page.
 */

export class ReputationError extends Error {}

export const DEFAULTS = {
  smsBody:
    "Hi {{contact.first_name}}, thanks for choosing {{business.name}}! Would you take a minute to leave us a review? {{review_link}}",
  emailSubject: "How did we do?",
  emailBody:
    "Hi {{contact.first_name}},\n\nThank you for choosing {{business.name}}. If you were happy with the work, a short review helps us more than anything:\n\n{{review_link}}\n\nThank you!",
} as const;

export type ReputationSettings = {
  reviewLink: string | null;
  smsBody: string;
  emailSubject: string;
  emailBody: string;
  /** What is looked up on Google Maps to show the business's own listing. */
  listing: string;
  /** True when the admin typed the lookup themselves. */
  listingTyped: boolean;
};
export type ReviewRequest = {
  id: string;
  contactId: string;
  contactName: string | null;
  channel: Channel;
  status: "sent" | "failed";
  result: string | null;
  source: "app" | "workflow";
  clickedAt: Date | null;
  dateAdded: Date;
};
export type ReputationStats = { sent: number; clicked: number; failed: number };

const clip = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\r\n/g, "\n").trim().slice(0, max) : "");

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const toSettings = (row: any): ReputationSettings => ({
  reviewLink: row?.review_link ?? null,
  smsBody: row?.sms_body || DEFAULTS.smsBody,
  emailSubject: row?.email_subject || DEFAULTS.emailSubject,
  emailBody: row?.email_body || DEFAULTS.emailBody,
  listing: row?.google_listing || [row?.business, row?.city, row?.state].filter(Boolean).join(" "),
  listingTyped: Boolean(row?.google_listing),
});

const SETTINGS = `select s.review_link, s.sms_body, s.email_subject, s.email_body, s.google_listing, l.name as business, l.city, l.state
  from locations l left join reputation_settings s on s.location_id = l.id where l.id = $1`;

export async function getSettings(db: Db, actor: Actor): Promise<ReputationSettings> {
  return db.withUser(actor.userId, async (client) => toSettings((await client.query(SETTINGS, [actor.locationId])).rows[0]));
}

/** Tidies a pasted review link, or says what is wrong with it. */
export function cleanReviewLink(raw: string): string | null {
  const typed = raw.trim();
  if (!typed) return null;
  let url: URL;
  try {
    url = new URL(/^https?:\/\//i.test(typed) ? typed : `https://${typed}`);
  } catch {
    throw new ReputationError("That review link does not look right. Paste the whole link.");
  }
  if (url.protocol !== "https:" || !url.hostname.includes(".") || url.username || url.password) {
    throw new ReputationError("The review link has to start with https://");
  }
  if (url.href.length > 1000) throw new ReputationError("That review link is too long.");
  return url.href;
}

async function asAdmin(db: Db, actor: Actor, run: (client: PoolClient) => Promise<void>): Promise<void> {
  await db.withUser(actor.userId, async (client) => {
    const ok = await client.query("select public.is_location_admin($1) as ok", [actor.locationId]);
    if (!ok.rows[0].ok) throw new ReputationError("Only an admin can change review settings.");
    await run(client);
  });
}

/** Saves (or, when left empty, removes) the link customers are sent to. */
export async function saveReviewLink(db: Db, actor: Actor, raw: string): Promise<void> {
  const link = cleanReviewLink(raw);
  await asAdmin(db, actor, async (client) => {
    await client.query(
      `insert into reputation_settings (location_id, review_link) values ($1, $2)
       on conflict (location_id) do update set review_link = excluded.review_link`,
      [actor.locationId, link],
    );
  });
}

/** Saves what the request says. An empty box goes back to the standard wording. */
export async function saveWording(db: Db, actor: Actor, input: { smsBody: string; emailSubject: string; emailBody: string }): Promise<void> {
  const sms = clip(input.smsBody, 600);
  const body = clip(input.emailBody, 5000);
  for (const [text, what] of [[sms, "text"], [body, "email"]] as const) {
    if (text && !text.includes("{{review_link}}")) {
      throw new ReputationError(`Keep {{review_link}} in the ${what}, or the customer gets no link to tap.`);
    }
  }
  await asAdmin(db, actor, async (client) => {
    await client.query(
      `insert into reputation_settings (location_id, sms_body, email_subject, email_body)
       values ($1, $2, $3, $4)
       on conflict (location_id) do update set sms_body = excluded.sms_body,
         email_subject = excluded.email_subject, email_body = excluded.email_body`,
      [actor.locationId, sms || null, clip(input.emailSubject, 300) || null, body || null],
    );
  });
}

/** Saves what to look up on Google Maps for the live listing. Empty goes back to the business name and town. */
export async function saveListing(db: Db, actor: Actor, raw: string): Promise<void> {
  const listing = clip(raw, 200).replace(/\s+/g, " ");
  await asAdmin(db, actor, async (client) => {
    await client.query(
      `insert into reputation_settings (location_id, google_listing) values ($1, $2)
       on conflict (location_id) do update set google_listing = excluded.google_listing`,
      [actor.locationId, listing || null],
    );
  });
}

/** The address of Google's own map card for a business, for showing in a frame. */
export function listingFrameUrl(listing: string): string | null {
  const wanted = listing.trim();
  return wanted ? `https://www.google.com/maps?q=${encodeURIComponent(wanted)}&output=embed` : null;
}

export async function saveSettings(
  db: Db,
  actor: Actor,
  input: { reviewLink: string; smsBody: string; emailSubject: string; emailBody: string },
): Promise<void> {
  // Checked before anything is written, so a bad link saves nothing.
  cleanReviewLink(input.reviewLink);
  await saveWording(db, actor, input);
  await saveReviewLink(db, actor, input.reviewLink);
}

export async function listRequests(db: Db, actor: Actor, limit = 100): Promise<ReviewRequest[]> {
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select r.id, r.contact_id, k.name, r.channel, r.status, r.result, r.source, r.clicked_at, r.date_added
         from review_requests r join contacts k on k.id = r.contact_id
        where r.location_id = $1 order by r.date_added desc, r.id limit $2`,
      [actor.locationId, limit],
    );
    return result.rows.map((row) => ({
      id: row.id,
      contactId: row.contact_id,
      contactName: row.name,
      channel: row.channel,
      status: row.status,
      result: row.result,
      source: row.source,
      clickedAt: row.clicked_at,
      dateAdded: row.date_added,
    }));
  });
}

export async function getStats(db: Db, actor: Actor, since: Date | null = null): Promise<ReputationStats> {
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select count(*) filter (where status = 'sent')::int as sent,
              count(*) filter (where clicked_at is not null)::int as clicked,
              count(*) filter (where status = 'failed')::int as failed
         from review_requests where location_id = $1 and ($2::timestamptz is null or date_added >= $2)`,
      [actor.locationId, since],
    );
    return result.rows[0];
  });
}

// ---------------------------------------------------------------- asking

const fill = (template: string, values: { business: string; link: string }, contact: Parameters<typeof fillBlanks>[1]) =>
  fillBlanks(
    template.replace(/\{\{\s*review_link\s*\}\}/gi, values.link).replace(/\{\{\s*business\.name\s*\}\}/gi, values.business),
    contact,
  )
    // "Hi , thanks" reads badly when the first name is not known.
    .replace(/^(Hi|Hello|Hey) ,/i, "$1,");

/**
 * Sends one review request on the system's connection and records it.
 * Returns one line saying what happened.
 */
export async function requestFromSystem(
  client: PoolClient,
  target: { locationId: string; contactId: string },
  channel: Channel,
  options: { senders?: Senders; siteBase?: string; source?: "app" | "workflow"; sentBy?: string | null } = {},
): Promise<string> {
  const found = await client.query(
    `select l.name as business, s.review_link, s.sms_body, s.email_subject, s.email_body
       from locations l left join reputation_settings s on s.location_id = l.id where l.id = $1`,
    [target.locationId],
  );
  if (!found.rows[0]) return "Not sent: the business was not found";
  const settings = toSettings(found.rows[0]);
  if (!settings.reviewLink) return "Not sent: add your review link in Reputation first";
  const person = await client.query(
    "select id, first_name, last_name, name, email::text as email, phone from contacts where id = $1 and location_id = $2 and deleted_at is null",
    [target.contactId, target.locationId],
  );
  const contact = person.rows[0];
  if (!contact) return "Not sent: the contact no longer exists";

  const slug = randomBytes(12).toString("hex").slice(0, 16);
  const base = (options.siteBase ?? process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "");
  const values = { business: found.rows[0].business as string, link: base ? `${base}/r/${slug}` : settings.reviewLink };
  const result = await sendFromSystem(
    client,
    target,
    channel === "SMS"
      ? { channel, body: fill(settings.smsBody, values, contact) }
      : { channel, subject: fill(settings.emailSubject, values, contact), body: fill(settings.emailBody, values, contact) },
    options.senders,
  );
  const sent = result.startsWith("Sent");
  await client.query(
    `insert into review_requests (location_id, contact_id, slug, channel, status, result, source, sent_by)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [target.locationId, target.contactId, slug, channel, sent ? "sent" : "failed", sent ? null : result.slice(0, 500), options.source ?? "app", options.sentBy ?? null],
  );
  return sent ? `Sent a review request by ${channel === "SMS" ? "text" : "email"}` : result;
}

/** A person on the team asks one contact for a review. Throws with the reason when it did not go. */
export async function sendRequest(
  db: Db,
  actor: Actor,
  contactId: string,
  channel: string,
  options: { senders?: Senders; siteBase?: string } = {},
): Promise<void> {
  if (channel !== "SMS" && channel !== "Email") throw new ReputationError("Choose text or email.");
  if (!isId(contactId)) throw new ReputationError("Pick a contact.");
  // Row level security decides whether this person may see the contact at all.
  const seen = await db.withUser(actor.userId, (client) =>
    client.query("select 1 from contacts where id = $1 and location_id = $2 and deleted_at is null", [contactId, actor.locationId]),
  );
  if (!seen.rowCount) throw new ReputationError("That contact was not found.");
  const result = await db.asSystem((client) =>
    requestFromSystem(client, { locationId: actor.locationId, contactId }, channel, { ...options, source: "app", sentBy: actor.userId }),
  );
  if (!result.startsWith("Sent")) throw new ReputationError(`${result}.`);
}

/** A customer tapped the link: note it, and say where to pass them on to. */
export async function followLink(db: Db, slug: string, now: Date = new Date()): Promise<string | null> {
  if (!/^[a-z0-9]{12,40}$/.test(slug)) return null;
  return db.asSystem(async (client) => {
    const found = await client.query(
      `update review_requests r set clicked_at = coalesce(r.clicked_at, $2)
         from reputation_settings s
        where r.slug = $1 and s.location_id = r.location_id and s.review_link is not null
      returning s.review_link`,
      [slug, now],
    );
    return (found.rows[0]?.review_link as string | undefined) ?? null;
  });
}
