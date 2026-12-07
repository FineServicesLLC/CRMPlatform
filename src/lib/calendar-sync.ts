import { isId } from "./contacts";
import type { Db } from "./db";
import { listEvents, mailboxFor, MailboxError, removeEvent, saveEvent, type Fetcher, type Mailbox, type OutsideEvent } from "./mailboxes";

/**
 * Keeps a copy of each appointment on the owner's connected calendar, and
 * reads what is already on that calendar so the week view can show it.
 *
 * Copying is best effort: an appointment is always saved here first, and a
 * calendar that cannot be reached never blocks or undoes that.
 */

type Env = Record<string, string | undefined>;

async function usable(db: Db, locationId: string, fetcher?: Fetcher, env?: Env): Promise<Mailbox | null> {
  const mailbox = await mailboxFor(db, locationId, fetcher, env);
  return mailbox?.calendarSync ? mailbox : null;
}

/** Copies one appointment to the connected calendar, or removes its copy if it was cancelled. */
export async function syncAppointment(db: Db, locationId: string, appointmentId: string, fetcher?: Fetcher, env?: Env): Promise<string> {
  if (!isId(appointmentId)) return "skipped";
  const mailbox = await usable(db, locationId, fetcher, env);
  if (!mailbox) return "skipped";
  const row = await db.asSystem(async (client) => {
    const found = await client.query(
      `select a.title, a.notes, a.address, a.start_time, a.end_time, a.status, a.external_provider, a.external_event_id,
              c.phone, c.email::text as email
         from appointments a join contacts c on c.id = a.contact_id
        where a.id = $1 and a.location_id = $2`,
      [appointmentId, locationId],
    );
    return found.rows[0];
  });
  if (!row) return "skipped";
  // A copy on a calendar that is no longer the connected one is left alone.
  const existing = row.external_provider === mailbox.provider ? (row.external_event_id as string | null) : null;
  try {
    if (row.status === "cancelled" || row.status === "invalid") {
      if (existing) await removeEvent(mailbox, existing);
      await db.asSystem((client) =>
        client.query("update appointments set external_provider = null, external_event_id = null where id = $1", [appointmentId]),
      );
      return "removed";
    }
    const reach = [row.phone, row.email].filter(Boolean).join(" · ");
    const id = await saveEvent(
      mailbox,
      {
        title: row.title,
        notes: [row.notes, reach].filter(Boolean).join("\n\n") || null,
        address: row.address,
        start: row.start_time,
        end: row.end_time,
      },
      existing,
    );
    await db.asSystem((client) =>
      client.query("update appointments set external_provider = $2, external_event_id = $3 where id = $1", [appointmentId, mailbox.provider, id]),
    );
    return "saved";
  } catch (error) {
    if (error instanceof MailboxError || (error instanceof Error && /timeout|aborted|fetch failed/i.test(error.message))) return "failed";
    throw error;
  }
}

/** Where an appointment's copy lives, read before the appointment is deleted. */
export async function copyOf(db: Db, locationId: string, appointmentId: string): Promise<string | null> {
  if (!isId(appointmentId)) return null;
  return db.asSystem(async (client) => {
    const found = await client.query(
      `select a.external_event_id from appointments a join mailbox_connections m on m.location_id = a.location_id
        where a.id = $1 and a.location_id = $2 and a.external_provider = m.provider`,
      [appointmentId, locationId],
    );
    return (found.rows[0]?.external_event_id as string | undefined) ?? null;
  });
}

export async function removeCopy(db: Db, locationId: string, eventId: string, fetcher?: Fetcher, env?: Env): Promise<void> {
  const mailbox = await usable(db, locationId, fetcher, env);
  if (!mailbox) return;
  try {
    await removeEvent(mailbox, eventId);
  } catch (error) {
    if (!(error instanceof MailboxError) && !(error instanceof Error && /timeout|aborted|fetch failed/i.test(error.message))) throw error;
  }
}

export type OutsideWeek = { calendar: "google" | "microsoft"; email: string; events: OutsideEvent[]; error?: string };

/**
 * Everything on the connected calendar in a stretch of time that did not
 * come from here, so the owner sees their other plans beside appointments.
 */
export async function outsideEvents(db: Db, locationId: string, range: { from: Date; to: Date }, fetcher?: Fetcher, env?: Env): Promise<OutsideWeek | null> {
  const mailbox = await usable(db, locationId, fetcher, env);
  if (!mailbox) return null;
  const mine = await db.asSystem(async (client) => {
    const rows = await client.query(
      "select external_event_id from appointments where location_id = $1 and external_provider = $2 and external_event_id is not null and end_time >= $3 and start_time < $4",
      [locationId, mailbox.provider, new Date(range.from.getTime() - 86400000), new Date(range.to.getTime() + 86400000)],
    );
    return new Set(rows.rows.map((row) => row.external_event_id as string));
  });
  try {
    const events = (await listEvents(mailbox, range)).filter((event) => !mine.has(event.id));
    return { calendar: mailbox.provider, email: mailbox.email, events };
  } catch (error) {
    if (error instanceof MailboxError) return { calendar: mailbox.provider, email: mailbox.email, events: [], error: error.message };
    if (error instanceof Error && /timeout|aborted|fetch failed/i.test(error.message)) {
      return { calendar: mailbox.provider, email: mailbox.email, events: [], error: "The calendar did not answer in time." };
    }
    throw error;
  }
}
