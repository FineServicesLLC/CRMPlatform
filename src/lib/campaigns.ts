import { createHmac, timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";
import { isId, type Actor } from "./contacts";
import { sendFromSystem, type Channel, type Senders } from "./conversations";
import type { Db } from "./db";
import { channelsOn } from "./message-services";
import { fillBlanks } from "./blanks";

/**
 * Marketing campaigns: one message, written once, sent to many contacts.
 *
 * A campaign is a draft until it is sent or given a time. At that moment the
 * list of people is fixed (one row each), and the sending itself happens in
 * small batches in the background, so a long list never holds a page open and
 * a crash half way never sends anyone the same message twice.
 *
 * The rules a careful sender follows are built in: people who opted out are
 * left off, every email carries a working unsubscribe link, every text says
 * how to stop, and texts only go out between 8 in the morning and 9 at night
 * in the business's own time zone.
 */

export class CampaignError extends Error {}

export type Audience = { kind: "all" } | { kind: "tag"; tag: string };
export type CampaignStatus = "draft" | "scheduled" | "sending" | "sent" | "cancelled";
export const STATUS_LABEL: Record<CampaignStatus, string> = {
  draft: "Draft",
  scheduled: "Scheduled",
  sending: "Sending",
  sent: "Sent",
  cancelled: "Stopped",
};
export type Counts = { pending: number; sent: number; failed: number; skipped: number };

export type Campaign = {
  id: string;
  name: string;
  channel: Channel;
  subject: string | null;
  body: string;
  audience: Audience;
  status: CampaignStatus;
  scheduledAt: Date | null;
  finishedAt: Date | null;
  dateAdded: Date;
  counts: Counts;
};

export type Recipient = { contactId: string; name: string | null; status: keyof Counts; result: string | null; handledAt: Date | null };

const SMS_LIMIT = 1600;
const STOP_LINE = "Reply STOP to opt out.";
/** Texts go out from 8:00 up to 9:00 at night, the hours US rules treat as safe. */
export const TEXT_HOURS = { from: 8, until: 21 } as const;

const clip = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\r\n/g, "\n").trim().slice(0, max) : "");

function toAudience(raw: unknown): Audience {
  const value = (raw ?? {}) as { kind?: unknown; tag?: unknown };
  return value.kind === "tag" && typeof value.tag === "string" && value.tag ? { kind: "tag", tag: value.tag } : { kind: "all" };
}

export const describeAudience = (audience: Audience) =>
  audience.kind === "tag" ? `Contacts tagged "${audience.tag}"` : "All contacts";

async function requireAdmin(client: PoolClient, locationId: string): Promise<void> {
  const result = await client.query("select public.is_location_admin($1) as ok", [locationId]);
  if (!result.rows[0].ok) throw new CampaignError("Only an admin can change campaigns.");
}

const COUNTS = `
  (select count(*) filter (where r.status = 'pending')::int from campaign_recipients r where r.campaign_id = c.id) as pending,
  (select count(*) filter (where r.status = 'sent')::int from campaign_recipients r where r.campaign_id = c.id) as sent,
  (select count(*) filter (where r.status = 'failed')::int from campaign_recipients r where r.campaign_id = c.id) as failed,
  (select count(*) filter (where r.status = 'skipped')::int from campaign_recipients r where r.campaign_id = c.id) as skipped`;

const SELECT = `select c.id, c.name, c.channel, c.subject, c.body, c.audience, c.status, c.scheduled_at, c.finished_at,
  c.date_added, ${COUNTS} from campaigns c`;

// Rows come straight from pg, which types them loosely.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const toCampaign = (row: any): Campaign => ({
  id: row.id,
  name: row.name,
  channel: row.channel,
  subject: row.subject,
  body: row.body,
  audience: toAudience(row.audience),
  status: row.status,
  scheduledAt: row.scheduled_at,
  finishedAt: row.finished_at,
  dateAdded: row.date_added,
  counts: { pending: row.pending, sent: row.sent, failed: row.failed, skipped: row.skipped },
});

// ---------------------------------------------------------------- reading

export async function listCampaigns(db: Db, actor: Actor): Promise<Campaign[]> {
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(`${SELECT} where c.location_id = $1 order by c.date_added desc, c.id`, [actor.locationId]);
    return result.rows.map(toCampaign);
  });
}

export async function getCampaign(db: Db, actor: Actor, id: string): Promise<Campaign | null> {
  if (!isId(id)) return null;
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(`${SELECT} where c.id = $1 and c.location_id = $2`, [id, actor.locationId]);
    return result.rows[0] ? toCampaign(result.rows[0]) : null;
  });
}

export async function listRecipients(db: Db, actor: Actor, id: string, limit = 200): Promise<Recipient[]> {
  if (!isId(id)) return [];
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select r.contact_id, k.name, r.status, r.result, r.handled_at
         from campaign_recipients r join contacts k on k.id = r.contact_id
        where r.campaign_id = $1 and r.location_id = $2
        order by (r.status = 'failed') desc, r.handled_at desc nulls last, k.name limit $3`,
      [id, actor.locationId, limit],
    );
    return result.rows.map((row) => ({
      contactId: row.contact_id,
      name: row.name,
      status: row.status,
      result: row.result,
      handledAt: row.handled_at,
    }));
  });
}

/** The tags in use, for the "who gets it" list. */
export async function tagChoices(db: Db, actor: Actor): Promise<string[]> {
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query("select name::text as name from tags where location_id = $1 order by name", [actor.locationId]);
    return result.rows.map((row) => row.name as string);
  });
}

// The people an audience covers. $1 business, $2 tag or null, $3 channel.
const AUDIENCE_FROM = `
  from contacts k
 where k.location_id = $1 and k.deleted_at is null
   and ($2::text is null or exists (
         select 1 from contact_tags ct join tags t on t.id = ct.tag_id
          where ct.contact_id = k.id and t.name = $2::citext))`;
const REACHABLE = `
   (case when $3 = 'SMS' then k.phone else k.email::text end) is not null
   and not k.dnd
   and coalesce(k.dnd_settings -> $3 ->> 'status', '') not in ('active', 'permanent')`;

/** How many people match, and how many of those can actually be sent to. */
export async function countAudience(
  db: Db,
  actor: Actor,
  channel: Channel,
  audience: Audience,
): Promise<{ matching: number; reachable: number }> {
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select count(*)::int as matching, count(*) filter (where ${REACHABLE})::int as reachable ${AUDIENCE_FROM}`,
      [actor.locationId, audience.kind === "tag" ? audience.tag : null, channel],
    );
    return result.rows[0];
  });
}

// --------------------------------------------------------------- building

export async function createCampaign(db: Db, actor: Actor, input: { name: string; channel: string }): Promise<string> {
  const name = clip(input.name, 120);
  if (!name) throw new CampaignError("Give the campaign a name.");
  if (input.channel !== "SMS" && input.channel !== "Email") throw new CampaignError("Choose text or email.");
  return db.withUser(actor.userId, async (client) => {
    await requireAdmin(client, actor.locationId);
    const result = await client.query(
      "insert into campaigns (location_id, name, channel, created_by) values ($1, $2, $3, $4) returning id",
      [actor.locationId, name, input.channel, actor.userId],
    );
    return result.rows[0].id as string;
  });
}

export type CampaignInput = { name: string; subject: string; body: string; audienceKind: string; tag: string };

/** Saves the draft. A campaign that has been sent or scheduled can no longer be changed. */
export async function updateCampaign(db: Db, actor: Actor, id: string, input: CampaignInput): Promise<void> {
  if (!isId(id)) throw new CampaignError("That campaign was not found.");
  const name = clip(input.name, 120);
  if (!name) throw new CampaignError("Give the campaign a name.");
  const tag = clip(input.tag, 100);
  if (input.audienceKind === "tag" && !tag) throw new CampaignError("Pick the tag this goes to.");
  const audience: Audience = input.audienceKind === "tag" ? { kind: "tag", tag } : { kind: "all" };
  await db.withUser(actor.userId, async (client) => {
    await requireAdmin(client, actor.locationId);
    const changed = await client.query(
      `update campaigns set name = $3, subject = $4, body = $5, audience = $6
        where id = $1 and location_id = $2 and status = 'draft'`,
      [id, actor.locationId, name, clip(input.subject, 300) || null, clip(input.body, 20000), JSON.stringify(audience)],
    );
    if (!changed.rowCount) throw new CampaignError("Only a draft can be changed.");
  });
}

export async function deleteCampaign(db: Db, actor: Actor, id: string): Promise<void> {
  if (!isId(id)) return;
  await db.withUser(actor.userId, async (client) => {
    await requireAdmin(client, actor.locationId);
    const gone = await client.query(
      "delete from campaigns where id = $1 and location_id = $2 and status not in ('scheduled', 'sending')",
      [id, actor.locationId],
    );
    if (!gone.rowCount) throw new CampaignError("Stop the campaign before deleting it.");
  });
}

// ---------------------------------------------------------------- sending

/**
 * Sends the campaign now, or at `when`. Fixes the list of people and returns
 * how many are on it. Nothing leaves here: the batches do the sending.
 */
export async function sendCampaign(
  db: Db,
  actor: Actor,
  id: string,
  options: { when?: Date | null; now?: Date; senders?: Senders } = {},
): Promise<number> {
  if (!isId(id)) throw new CampaignError("That campaign was not found.");
  const now = options.now ?? new Date();
  const when = options.when ?? now;
  if (Number.isNaN(when.getTime())) throw new CampaignError("That time does not look right.");
  if (when.getTime() < now.getTime() - 60_000) throw new CampaignError("Pick a time that has not passed yet.");
  if (when.getTime() > now.getTime() + 366 * 86400000) throw new CampaignError("Pick a time within the next year.");

  const campaign = await db.withUser(actor.userId, async (client) => {
    await requireAdmin(client, actor.locationId);
    const found = await client.query(`${SELECT} where c.id = $1 and c.location_id = $2`, [id, actor.locationId]);
    return found.rows[0] ? toCampaign(found.rows[0]) : null;
  });
  if (!campaign) throw new CampaignError("That campaign was not found.");
  if (campaign.status !== "draft") throw new CampaignError("This campaign has already been sent or scheduled.");
  if (!campaign.body) throw new CampaignError("Write the message first.");
  if (campaign.channel === "Email" && !campaign.subject) throw new CampaignError("Give the email a subject.");

  const on = options.senders
    ? { sms: Boolean(options.senders.SMS), email: Boolean(options.senders.Email) }
    : await channelsOn(db, actor.locationId);
  if (campaign.channel === "SMS" ? !on.sms : !on.email) {
    throw new CampaignError(
      campaign.channel === "SMS"
        ? "Texting is not connected yet. Connect it in Settings, then send."
        : "Email is not connected yet. Connect it in Settings, then send.",
    );
  }

  return db.asSystem(async (client) => {
    const claimed = await client.query(
      "update campaigns set status = 'scheduled', scheduled_at = $3 where id = $1 and location_id = $2 and status = 'draft'",
      [id, actor.locationId, when],
    );
    if (!claimed.rowCount) throw new CampaignError("This campaign has already been sent or scheduled.");
    const added = await client.query(
      `insert into campaign_recipients (location_id, campaign_id, contact_id)
       select k.location_id, $4, k.id ${AUDIENCE_FROM} and ${REACHABLE}`,
      [actor.locationId, campaign.audience.kind === "tag" ? campaign.audience.tag : null, campaign.channel, id],
    );
    if (!added.rowCount) throw new CampaignError("Nobody on that list can be sent to right now.");
    return added.rowCount;
  });
}

/** Stops a campaign. People already sent to stay sent; the rest are left out. */
export async function cancelCampaign(db: Db, actor: Actor, id: string): Promise<void> {
  if (!isId(id)) return;
  await db.withUser(actor.userId, async (client) => {
    await requireAdmin(client, actor.locationId);
    const found = await client.query("select 1 from campaigns where id = $1 and location_id = $2", [id, actor.locationId]);
    if (!found.rowCount) throw new CampaignError("That campaign was not found.");
  });
  await db.asSystem(async (client) => {
    const stopped = await client.query(
      `update campaigns set status = 'cancelled', finished_at = now()
        where id = $1 and location_id = $2 and status in ('scheduled', 'sending')`,
      [id, actor.locationId],
    );
    if (!stopped.rowCount) return;
    await client.query(
      `update campaign_recipients set status = 'skipped', result = 'Stopped before it was sent', handled_at = now()
        where campaign_id = $1 and status = 'pending'`,
      [id],
    );
  });
}

// ------------------------------------------------------------ unsubscribe

const signature = (contactId: string, secret: string) =>
  createHmac("sha256", secret).update(`crm-platform unsubscribe v1:${contactId}`).digest("hex").slice(0, 32);

/** The hard-to-forge part of a contact's unsubscribe link. */
export const unsubscribeToken = (contactId: string, secret: string) => `${contactId}.${signature(contactId, secret)}`;

function readToken(token: string, secret: string): string | null {
  const [contactId, sig, ...rest] = token.split(".");
  if (rest.length || !contactId || !sig || !isId(contactId) || !secret) return null;
  const expected = Buffer.from(signature(contactId, secret));
  const given = Buffer.from(sig);
  return given.length === expected.length && timingSafeEqual(given, expected) ? contactId : null;
}

/** Who an unsubscribe link is for: the business's name, or null for a bad link. */
export async function unsubscribeTarget(db: Db, token: string, secret: string): Promise<{ business: string } | null> {
  const contactId = readToken(token, secret);
  if (!contactId) return null;
  return db.asSystem(async (client) => {
    const found = await client.query(
      "select l.name from contacts k join locations l on l.id = k.location_id where k.id = $1 and k.deleted_at is null",
      [contactId],
    );
    return found.rows[0] ? { business: found.rows[0].name as string } : null;
  });
}

/** Stops emails to the contact the link belongs to. True when it worked. */
export async function unsubscribe(db: Db, token: string, secret: string): Promise<boolean> {
  const contactId = readToken(token, secret);
  if (!contactId) return false;
  return db.asSystem(async (client) => {
    const changed = await client.query(
      `update contacts set dnd_settings = jsonb_set(coalesce(dnd_settings, '{}'), '{Email}', $2::jsonb)
        where id = $1 and deleted_at is null`,
      [contactId, JSON.stringify({ status: "active", message: "Unsubscribed by the link in an email" })],
    );
    return Boolean(changed.rowCount);
  });
}

// ---------------------------------------------------------- the batches

type Business = { name: string; address: string | null; city: string | null; state: string | null; postal_code: string | null };

/** The text as it leaves: blanks filled, and the "how to stop" line added. */
export function finishBody(
  channel: Channel,
  body: string,
  contact: Parameters<typeof fillBlanks>[1] & { id: string },
  business: Business,
  links: { siteBase: string; secret: string },
): string {
  const filled = fillBlanks(body, contact);
  if (channel === "SMS") {
    if (/\bstop\b/i.test(filled)) return filled.slice(0, SMS_LIMIT);
    return `${filled.slice(0, SMS_LIMIT - STOP_LINE.length - 1)}\n${STOP_LINE}`;
  }
  const where = [business.address, business.city, [business.state, business.postal_code].filter(Boolean).join(" ")]
    .filter(Boolean)
    .join(", ");
  const stop =
    links.siteBase && links.secret
      ? `Unsubscribe: ${links.siteBase}/u/${unsubscribeToken(contact.id, links.secret)}`
      : "To stop these emails, reply with the word unsubscribe.";
  return `${filled}\n\n--\n${[business.name, where].filter(Boolean).join("\n")}\n${stop}`;
}

/**
 * Sends the campaign messages that are due, up to `limit` of them or until
 * the time budget runs out. Safe to call often and from several places: each
 * person's row is locked while their message goes out.
 */
export async function runDueCampaigns(
  db: Db,
  options: { now?: Date; limit?: number; budgetMs?: number; senders?: Senders; siteBase?: string; secret?: string } = {},
): Promise<number> {
  const now = options.now ?? new Date();
  const limit = options.limit ?? 40;
  const deadline = Date.now() + (options.budgetMs ?? 15000);
  const links = {
    siteBase: options.siteBase ?? (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, ""),
    secret: options.secret ?? process.env.DATABASE_URL ?? "",
  };
  let handled = 0;

  while (handled < limit && Date.now() < deadline) {
    const did = await db.asSystem(async (client) => {
      const next = await client.query(
        `select r.id, r.contact_id, c.id as campaign_id, c.location_id, c.channel, c.subject, c.body,
                l.name, l.address, l.city, l.state, l.postal_code
           from campaign_recipients r
           join campaigns c on c.id = r.campaign_id
           join locations l on l.id = c.location_id
          where r.status = 'pending' and c.status in ('scheduled', 'sending') and c.scheduled_at <= $1
            and (c.channel <> 'SMS'
                 or extract(hour from ($1::timestamptz at time zone l.timezone)) between $2 and $3)
          order by c.scheduled_at, r.id
          limit 1 for update of r skip locked`,
        [now, TEXT_HOURS.from, TEXT_HOURS.until - 1],
      );
      const row = next.rows[0];
      if (!row) return false;
      await client.query("update campaigns set status = 'sending' where id = $1 and status = 'scheduled'", [row.campaign_id]);

      const found = await client.query(
        "select id, first_name, last_name, name, email::text as email, phone from contacts where id = $1 and deleted_at is null",
        [row.contact_id],
      );
      const contact = found.rows[0];
      let result = "Not sent: the contact no longer exists";
      if (contact) {
        const channel = row.channel as Channel;
        result = await sendFromSystem(
          client,
          { locationId: row.location_id, contactId: row.contact_id },
          {
            channel,
            subject: channel === "Email" ? fillBlanks(row.subject ?? "", contact) : undefined,
            body: finishBody(channel, row.body, contact, row, links),
          },
          options.senders,
          "campaign",
        );
      }
      const status = result.startsWith("Sent") ? "sent" : /opted out|no phone|no email|no longer exists/.test(result) ? "skipped" : "failed";
      await client.query("update campaign_recipients set status = $2, result = $3, handled_at = $4 where id = $1", [
        row.id,
        status,
        result.slice(0, 500),
        now,
      ]);
      return true;
    });
    if (!did) break;
    handled += 1;
  }

  // A campaign with nobody left to send to is finished.
  await db.asSystem((client) =>
    client.query(
      `update campaigns c set status = 'sent', finished_at = $1
        where c.status in ('scheduled', 'sending') and c.scheduled_at <= $1
          and not exists (select 1 from campaign_recipients r where r.campaign_id = c.id and r.status = 'pending')`,
      [now],
    ),
  );
  return handled;
}
