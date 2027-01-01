import { applePush, type PushSender } from "./apple-push";
import { formatPhone, normalizePhone, type Actor } from "./contacts";
import type { Senders } from "./conversations";
import type { Db } from "./db";
import { FacebookError, mapLead, type LeadDetails, type MappedLead } from "./facebook-leads";
import { sendToPhones } from "./push-devices";

/**
 * Tells the business itself, by text, by email and on the iPhone app, the moment a Facebook lead
 * lands. Nothing here ever writes to the lead: the only addresses used are the
 * ones an admin saved in Settings and the phones admins turned alerts on for.
 */

const MAX_ATTEMPTS = 5;
const TEXT_LIMIT = 480;
const PUSH_LIMIT = 300;

export type LeadAlerts = { phone: string | null; email: string | null; lastSentAt: Date | null; lastError: string | null };

type SendersFor = (locationId: string) => Promise<Senders>;
type Message = { subject: string; text: string; email: string };
type LeadMessage = Message & { push: { title: string; body: string } };

async function requireAdmin(client: import("pg").PoolClient, actor: Actor): Promise<void> {
  const row = await client.query("select 1 from location_users where location_id = $1 and user_id = $2 and role = 'admin'", [
    actor.locationId,
    actor.userId,
  ]);
  if (!row.rowCount) throw new FacebookError("Only an admin can change lead alerts.");
}

export async function getLeadAlerts(db: Db, actor: Actor): Promise<LeadAlerts | null> {
  return db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    const row = await client.query("select phone, email, last_sent_at, last_error from lead_alerts where location_id = $1", [actor.locationId]);
    const found = row.rows[0];
    return found ? { phone: found.phone, email: found.email, lastSentAt: found.last_sent_at, lastError: found.last_error } : null;
  });
}

/** Saves where alerts go. Both blank turns them off. */
export async function saveLeadAlerts(db: Db, actor: Actor, input: { phone: string; email: string }): Promise<void> {
  const phone = input.phone.trim() ? normalizePhone(input.phone) : null;
  if (input.phone.trim() && !phone) throw new FacebookError("That phone number does not look right. Use 10 digits.");
  const email = input.email.trim().toLowerCase() || null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new FacebookError("That email does not look right.");
  await db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    if (!phone && !email) {
      await client.query("delete from lead_alerts where location_id = $1", [actor.locationId]);
      return;
    }
    await client.query(
      `insert into lead_alerts (location_id, phone, email) values ($1, $2, $3)
       on conflict (location_id) do update set phone = excluded.phone, email = excluded.email, last_error = null`,
      [actor.locationId, phone, email],
    );
  });
}

/** Plain characters only: one curly quote or long dash makes a text cost twice as much. */
const plain = (value: string) =>
  value
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2010-\u2015]/g, "-")
    .replace(/\u2026/g, "...");

/** What the alert says: who, how to call them, what they want, and where to open them. */
export function leadMessage(lead: MappedLead, link: string): LeadMessage {
  const name = [lead.firstName, lead.lastName].filter(Boolean).join(" ") || "No name given";
  const phone = formatPhone(lead.phone) || "no phone number";
  const place = [lead.address1, lead.city, lead.postalCode].filter(Boolean).join(", ");
  const answers = lead.answers.map(({ question, answer }) => `${question.replace(/\s*\(.*\)\s*$/, "").replace(/[?:]+$/, "")}: ${answer}`);
  const head = `New Facebook lead: ${name}, ${phone}`;

  // The text stays short: as many answers as fit, and always the link.
  const ending = `\n${link}`;
  let text = plain(head).slice(0, TEXT_LIMIT - ending.length);
  for (const line of [place, ...answers.map((answer) => answer.slice(0, 120))].filter(Boolean)) {
    const next = `${text}\n${plain(line)}`;
    if (next.length + ending.length > TEXT_LIMIT) break;
    text = next;
  }
  const email = [head, lead.email ? `Email: ${lead.email}` : "", place ? `Address: ${place}` : "", ...answers, "", `Open in Pipeline HQ: ${link}`];
  const push = { title: `New lead: ${name}`.slice(0, 100), body: [phone, place, ...answers].filter(Boolean).join("\n").slice(0, PUSH_LIMIT) };
  return { subject: `New lead: ${name}, ${phone}`, text: text + ending, email: email.filter((line, index) => line || index === email.length - 2).join("\n"), push };
}

/** Sends over every channel that was asked for. One working channel counts as told. */
async function deliver(senders: Senders, to: { phone: string | null; email: string | null }, message: Message): Promise<{ sent: string[]; problems: string[] }> {
  const sent: string[] = [];
  const problems: string[] = [];
  const attempt = async (label: string, run: () => Promise<unknown>) => {
    try {
      await run();
      sent.push(label);
    } catch (error) {
      problems.push(`${label}: ${error instanceof Error ? error.message.slice(0, 200) : "could not be sent"}`);
    }
  };
  const { phone, email } = to;
  const { SMS: sms, Email: mail } = senders;
  await Promise.all([
    phone
      ? attempt("Text", async () => {
          if (!sms) throw new Error("texting is not connected yet. Add your Quo key in Texting and email.");
          await sms.send({ to: phone, from: sms.from, subject: null, body: message.text });
        })
      : null,
    email
      ? attempt("Email", async () => {
          if (!mail) throw new Error("no mailbox is connected. Connect one in Integrations.");
          await mail.send({ to: email, from: mail.from, subject: message.subject, body: message.email });
        })
      : null,
  ]);
  return { sent, problems };
}

async function record(db: Db, locationId: string, outcome: { sent: string[]; problems: string[] }): Promise<void> {
  await db.asSystem((client) =>
    client.query("update lead_alerts set last_sent_at = case when $2 then now() else last_sent_at end, last_error = $3 where location_id = $1", [
      locationId,
      outcome.sent.length > 0,
      outcome.problems.join(" ").slice(0, 500) || null,
    ]),
  );
}

/** Sends a made-up lead to the saved phone and email, to prove they work. Returns what went out. */
export async function sendTestAlert(db: Db, actor: Actor, sendersFor: SendersFor, siteBase: string): Promise<string> {
  const saved = await getLeadAlerts(db, actor);
  if (!saved) throw new FacebookError("Save a phone number or an email first.");
  const message = {
    subject: "Test: new lead alert",
    text: `Test from Pipeline HQ. New Facebook leads will be sent here like this.\n${siteBase}/contacts`,
    email: `Test from Pipeline HQ. New Facebook leads will be sent here like this.\n\n${siteBase}/contacts`,
  };
  const outcome = await deliver(await sendersFor(actor.locationId), saved, message);
  await record(db, actor.locationId, outcome);
  if (outcome.problems.length) {
    throw new FacebookError(`${outcome.sent.length ? `${outcome.sent.join(" and ")} sent. ` : ""}${outcome.problems.join(" ")}`);
  }
  return outcome.sent.join(" and ");
}

/**
 * Alerts every imported lead that has not been alerted yet. Each is claimed
 * first, so two requests at once cannot both send it. Leads from before alerts
 * were set up, or more than a day old, are left alone.
 */
export async function sendDueLeadAlerts(db: Db, sendersFor: SendersFor, siteBase: string, push: PushSender = applePush, limit = 10): Promise<number> {
  const due = await db.asSystem(async (client) => {
    const rows = await client.query(
      `with claimed as (
         update facebook_leads l set alert_claimed_at = now(), alert_attempts = l.alert_attempts + 1
          where l.id in (
            select w.id from facebook_leads w
             where w.status = 'imported' and w.alerted_at is null and w.details is not null and w.contact_id is not null
               and w.alert_attempts < $1 and w.received_at > now() - interval '1 day'
               and (w.alert_claimed_at is null or w.alert_claimed_at < now() - interval '2 minutes')
               and (exists (select 1 from lead_alerts a where a.location_id = w.location_id and a.date_added <= w.received_at)
                 or exists (select 1 from push_devices d join location_users m on m.location_id = d.location_id and m.user_id = d.user_id and m.role = 'admin'
                             where d.location_id = w.location_id and d.date_added <= w.received_at))
             order by w.received_at limit $2 for update of w skip locked)
         returning l.id, l.location_id, l.contact_id, l.details, l.received_at)
       select c.id, c.location_id, c.contact_id, c.details, a.phone, a.email,
              array(select d.token from push_devices d
                      join location_users m on m.location_id = d.location_id and m.user_id = d.user_id and m.role = 'admin'
                     where d.location_id = c.location_id and d.date_added <= c.received_at) as tokens
         from claimed c left join lead_alerts a on a.location_id = c.location_id and a.date_added <= c.received_at`,
      [MAX_ATTEMPTS, limit],
    );
    return rows.rows as {
      id: string;
      location_id: string;
      contact_id: string;
      details: LeadDetails;
      phone: string | null;
      email: string | null;
      tokens: string[];
    }[];
  });
  let told = 0;
  for (const row of due) {
    const path = `/contacts/${row.contact_id}`;
    const message = leadMessage(mapLead(row.details), `${siteBase}${path}`);
    // Separate, so a broken mailbox never holds up the phone, or the reverse.
    const [written, phones] = await Promise.all([
      row.phone || row.email ? deliverFrom(sendersFor, row.location_id, row, message) : null,
      row.tokens.length ? sendToPhones(db, row.tokens, { id: row.id, path, ...message.push }, push) : null,
    ]);
    if (written?.sent.length || phones?.sent) {
      await db.asSystem((client) => client.query("update facebook_leads set alerted_at = now() where id = $1", [row.id]));
      told++;
    }
    const problems = [...(written?.problems ?? []), ...(phones?.problems ?? [])];
    if (problems.length) console.error("lead alert problem", row.id, problems.join(" "));
    if (written) await record(db, row.location_id, written);
  }
  return told;
}

/** Like deliver, but a failure to open the mailbox or texting service is a problem to report, not a crash. */
async function deliverFrom(
  sendersFor: SendersFor,
  locationId: string,
  to: { phone: string | null; email: string | null },
  message: Message,
): Promise<{ sent: string[]; problems: string[] }> {
  try {
    return await deliver(await sendersFor(locationId), to, message);
  } catch (error) {
    return { sent: [], problems: [error instanceof Error ? error.message : "Could not be sent."] };
  }
}
