import type { PoolClient, QueryResultRow } from "pg";
import { isId, type Actor } from "./contacts";
import type { Db } from "./db";
import { zonedToUtc } from "./format";

/**
 * Calendars and the appointments on them.
 *
 * Runs as the person in `actor`, so the database's row level security decides
 * what they can reach: an appointment is visible to whoever can see its contact.
 */

export class CalendarError extends Error {}

export const APPOINTMENT_STATUSES = ["confirmed", "new", "showed", "noshow", "cancelled", "invalid"] as const;
export type AppointmentStatus = (typeof APPOINTMENT_STATUSES)[number];

export const STATUS_LABELS: Record<AppointmentStatus, string> = {
  confirmed: "Confirmed",
  new: "Unconfirmed",
  showed: "Showed",
  noshow: "No-show",
  cancelled: "Cancelled",
  invalid: "Invalid",
};

export type Calendar = { id: string; name: string; slotMinutes: number };

export type Appointment = {
  id: string;
  calendarId: string;
  calendarName: string;
  contactId: string;
  contactName: string;
  contactPhone: string | null;
  title: string;
  notes: string | null;
  address: string | null;
  start: Date;
  end: Date;
  status: AppointmentStatus;
};

export type AppointmentInput = {
  contactId?: string;
  calendarId?: string;
  title?: string;
  /** Date and time as typed, read as a clock time at the business. */
  start?: string;
  minutes?: string | number;
  address?: string;
  notes?: string;
};

const blank = (value: string | undefined) => value?.trim() || null;

/** The business's calendars. The first one is made the first time it is needed. */
async function calendarsFor(client: PoolClient, locationId: string): Promise<Calendar[]> {
  const read = () =>
    client.query(
      `select id, name, slot_minutes from calendars
        where location_id = $1 and is_active order by date_added, id`,
      [locationId],
    );
  let result = await read();
  if (!result.rowCount) {
    await client.query("insert into calendars (location_id, name) values ($1, 'Estimates')", [locationId]);
    result = await read();
  }
  return result.rows.map((row) => ({ id: row.id, name: row.name, slotMinutes: row.slot_minutes }));
}

export async function listCalendars(db: Db, actor: Actor): Promise<Calendar[]> {
  return db.withUser(actor.userId, (client) => calendarsFor(client, actor.locationId));
}

export async function createCalendar(db: Db, actor: Actor, rawName: string, rawMinutes?: string): Promise<void> {
  const name = rawName.trim();
  if (!name) throw new CalendarError("Give the calendar a name.");
  const minutes = rawMinutes?.trim() ? Number(rawMinutes) : 60;
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 1440) {
    throw new CalendarError("Appointment length must be between 5 minutes and 24 hours.");
  }
  await db.withUser(actor.userId, (client) =>
    client.query("insert into calendars (location_id, name, slot_minutes) values ($1, $2, $3)", [
      actor.locationId,
      name,
      minutes,
    ]),
  );
}

const SELECT = `
  select a.id, a.calendar_id, cal.name as calendar_name, a.contact_id,
         coalesce(c.name, c.company_name, c.email::text, c.phone, 'No name') as contact_name,
         c.phone as contact_phone, a.title, a.notes, a.address, a.start_time, a.end_time, a.status
    from appointments a
    join calendars cal on cal.id = a.calendar_id
    join contacts c on c.id = a.contact_id`;

const toAppointment = (row: QueryResultRow): Appointment => ({
  id: row.id,
  calendarId: row.calendar_id,
  calendarName: row.calendar_name,
  contactId: row.contact_id,
  contactName: row.contact_name,
  contactPhone: row.contact_phone,
  title: row.title,
  notes: row.notes,
  address: row.address,
  start: row.start_time,
  end: row.end_time,
  status: row.status,
});

/** Appointments that start inside a stretch of time, earliest first. */
export async function listAppointments(db: Db, actor: Actor, range: { from: Date; to: Date }): Promise<Appointment[]> {
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `${SELECT} where a.location_id = $1 and a.start_time >= $2 and a.start_time < $3
        order by a.start_time, a.id limit 1000`,
      [actor.locationId, range.from, range.to],
    );
    return result.rows.map(toAppointment);
  });
}

export async function listContactAppointments(db: Db, actor: Actor, contactId: string): Promise<Appointment[]> {
  if (!isId(contactId)) return [];
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `${SELECT} where a.location_id = $1 and a.contact_id = $2 order by a.start_time desc limit 100`,
      [actor.locationId, contactId],
    );
    return result.rows.map(toAppointment);
  });
}

export async function getAppointment(db: Db, actor: Actor, id: string): Promise<Appointment | null> {
  if (!isId(id)) return null;
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(`${SELECT} where a.location_id = $1 and a.id = $2`, [actor.locationId, id]);
    return result.rows[0] ? toAppointment(result.rows[0]) : null;
  });
}

function readWhen(input: AppointmentInput, timeZone: string, fallbackMinutes: number) {
  const start = input.start?.trim() ? zonedToUtc(input.start, timeZone) : null;
  if (!start || !/T\d{2}:\d{2}/.test(input.start ?? "")) throw new CalendarError("Pick a date and a time.");
  const typed = String(input.minutes ?? "").trim();
  const minutes = typed ? Number(typed) : fallbackMinutes;
  if (!Number.isInteger(minutes) || minutes < 5 || minutes > 1440) {
    throw new CalendarError("Length must be between 5 minutes and 24 hours.");
  }
  return { start, end: new Date(start.getTime() + minutes * 60000) };
}

/** Books an appointment and returns its id. */
export async function createAppointment(
  db: Db,
  actor: Actor,
  input: AppointmentInput,
  timeZone: string,
): Promise<string> {
  const contactId = input.contactId?.trim() ?? "";
  if (!isId(contactId)) throw new CalendarError("Pick who the appointment is with.");
  return db.withUser(actor.userId, async (client) => {
    const calendars = await calendarsFor(client, actor.locationId);
    const calendar = input.calendarId?.trim()
      ? calendars.find((entry) => entry.id === input.calendarId?.trim())
      : calendars[0];
    if (!calendar) throw new CalendarError("That calendar was not found.");
    const { start, end } = readWhen(input, timeZone, calendar.slotMinutes);
    const result = await client.query(
      `insert into appointments (location_id, calendar_id, contact_id, title, notes, address, start_time, end_time, assigned_to)
       select c.location_id, $3, c.id, coalesce($4, $9 || ' with ' || coalesce(c.name, c.company_name, 'contact')), $5, $6, $7, $8, $10
         from contacts c where c.id = $1 and c.location_id = $2 and c.deleted_at is null
       returning id`,
      [
        contactId,
        actor.locationId,
        calendar.id,
        blank(input.title),
        blank(input.notes),
        blank(input.address),
        start,
        end,
        calendar.name,
        actor.userId,
      ],
    );
    if (!result.rowCount) throw new CalendarError("That contact was not found.");
    return result.rows[0].id as string;
  });
}

/** Moves an appointment to a new time, keeping who it is with. */
export async function rescheduleAppointment(
  db: Db,
  actor: Actor,
  id: string,
  input: Pick<AppointmentInput, "start" | "minutes">,
  timeZone: string,
): Promise<void> {
  if (!isId(id)) throw new CalendarError("That appointment was not found.");
  await db.withUser(actor.userId, async (client) => {
    const current = await client.query(
      "select start_time, end_time from appointments where id = $1 and location_id = $2",
      [id, actor.locationId],
    );
    if (!current.rowCount) throw new CalendarError("That appointment was not found.");
    const length = Math.round((current.rows[0].end_time - current.rows[0].start_time) / 60000);
    const { start, end } = readWhen(input, timeZone, length);
    await client.query("update appointments set start_time = $3, end_time = $4 where id = $1 and location_id = $2", [
      id,
      actor.locationId,
      start,
      end,
    ]);
  });
}

export async function setAppointmentStatus(db: Db, actor: Actor, id: string, status: string): Promise<void> {
  if (!isId(id)) return;
  if (!(APPOINTMENT_STATUSES as readonly string[]).includes(status)) throw new CalendarError("Unknown status.");
  await db.withUser(actor.userId, (client) =>
    client.query("update appointments set status = $3 where id = $1 and location_id = $2", [
      id,
      actor.locationId,
      status,
    ]),
  );
}

export async function deleteAppointment(db: Db, actor: Actor, id: string): Promise<void> {
  if (!isId(id)) return;
  await db.withUser(actor.userId, (client) =>
    client.query("delete from appointments where id = $1 and location_id = $2", [id, actor.locationId]),
  );
}
