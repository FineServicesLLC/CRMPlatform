import type { PoolClient } from "pg";
import type { Db } from "./db";
import { zonedToUtc } from "./format";

/**
 * Contacts and the things that hang off them (tags, notes, tasks, activity).
 *
 * Every function runs as the person in `actor`, so the database's row level
 * security decides what they can reach. `locationId` narrows to the business
 * they are working in; it is never trusted on its own.
 */

export type Actor = { userId: string; locationId: string };

export class ContactError extends Error {}

export type ContactSummary = {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  companyName: string | null;
  tags: string[];
  dnd: boolean;
  dateAdded: Date;
  lastActivity: Date | null;
};

export type Contact = ContactSummary & {
  firstName: string | null;
  lastName: string | null;
  type: string;
  source: string | null;
  assignedTo: string | null;
  address1: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
  website: string | null;
  timezone: string | null;
  dateOfBirth: string | null;
};

export type ContactInput = {
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  companyName?: string;
  type?: string;
  source?: string;
  address1?: string;
  city?: string;
  state?: string;
  postalCode?: string;
  country?: string;
  website?: string;
  timezone?: string;
  dateOfBirth?: string;
};

export const PAGE_SIZES = [20, 50, 100] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isId = (value: string) => UUID.test(value);

/**
 * Turns what a person typed into the stored form (+13125550100). Ten digits
 * are read as a US or Canadian number. Returns null when it cannot be a
 * phone number.
 */
export function normalizePhone(raw: string): string | null {
  const trimmed = raw.trim();
  const digits = trimmed.replace(/\D/g, "");
  if (trimmed.startsWith("+")) return /^[1-9]\d{6,14}$/.test(digits) ? `+${digits}` : null;
  if (digits.length === 10 && /^[2-9]/.test(digits)) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return null;
}

/** +13125550100 shown as (312) 555-0100; other countries shown as stored. */
export function formatPhone(stored: string | null): string {
  if (!stored) return "";
  const match = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(stored);
  return match ? `(${match[1]}) ${match[2]}-${match[3]}` : stored;
}

const blankToNull = (value: string | undefined) => {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
};

function clean(input: ContactInput) {
  const email = blankToNull(input.email)?.toLowerCase() ?? null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new ContactError("That email does not look right.");

  const typedPhone = blankToNull(input.phone);
  const phone = typedPhone ? normalizePhone(typedPhone) : null;
  if (typedPhone && !phone) {
    throw new ContactError("That phone number does not look right. Use 10 digits, or start with + for other countries.");
  }

  const dateOfBirth = blankToNull(input.dateOfBirth);
  if (dateOfBirth && (!/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth) || Number.isNaN(Date.parse(dateOfBirth)))) {
    throw new ContactError("That date of birth does not look right.");
  }

  const values = {
    first_name: blankToNull(input.firstName),
    last_name: blankToNull(input.lastName),
    email,
    phone,
    company_name: blankToNull(input.companyName),
    type: blankToNull(input.type) ?? "lead",
    source: blankToNull(input.source),
    address1: blankToNull(input.address1),
    city: blankToNull(input.city),
    state: blankToNull(input.state),
    postal_code: blankToNull(input.postalCode),
    country: blankToNull(input.country),
    website: blankToNull(input.website),
    timezone: blankToNull(input.timezone),
    date_of_birth: dateOfBirth,
  };
  if (!values.first_name && !values.last_name && !email && !phone) {
    throw new ContactError("Enter at least a name, an email or a phone number.");
  }
  return values;
}

/** One person per email and per phone number within a business. */
async function refuseDuplicate(
  client: PoolClient,
  actor: Actor,
  values: { email: string | null; phone: string | null },
  exceptId: string | null,
) {
  if (!values.email && !values.phone) return;
  const found = await client.query(
    `select email::text = $2 as same_email
       from contacts
      where location_id = $1 and deleted_at is null
        and (email = $2::citext or phone = $3)
        and ($4::uuid is null or id <> $4)
      limit 1`,
    [actor.locationId, values.email, values.phone, exceptId],
  );
  if (found.rowCount) {
    throw new ContactError(
      found.rows[0].same_email
        ? "A contact with this email already exists."
        : "A contact with this phone number already exists.",
    );
  }
}

const SUMMARY_COLUMNS = `
  c.id, c.name, c.email::text as email, c.phone, c.company_name, c.dnd, c.date_added, c.last_activity,
  coalesce((select array_agg(t.name::text order by t.name)
              from contact_tags ct join tags t on t.id = ct.tag_id
             where ct.contact_id = c.id), '{}') as tags`;

// Rows come straight from pg, which types them loosely.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const toSummary = (row: any): ContactSummary => ({
  id: row.id,
  name: row.name,
  email: row.email,
  phone: row.phone,
  companyName: row.company_name,
  tags: row.tags,
  dnd: row.dnd,
  dateAdded: row.date_added,
  lastActivity: row.last_activity,
});

export async function listContacts(
  db: Db,
  actor: Actor,
  options: { search?: string; page?: number; pageSize?: number } = {},
): Promise<{ rows: ContactSummary[]; total: number; page: number; pageSize: number }> {
  const term = (options.search ?? "").trim();
  const pageSize = (PAGE_SIZES as readonly number[]).includes(options.pageSize ?? 0) ? options.pageSize! : 20;
  const page = Math.max(1, Math.floor(options.page ?? 1) || 1);
  const pattern = `%${term.replace(/[\\%_]/g, "\\$&")}%`;
  // People search phone numbers the way they say them, without the +1.
  const digits = term.replace(/\D/g, "");
  const phonePattern = digits.length >= 3 && /^[\d\s().+-]+$/.test(term) ? `%${digits}%` : null;

  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select ${SUMMARY_COLUMNS}, count(*) over ()::int as total
         from contacts c
        where c.location_id = $1 and c.deleted_at is null
          and ($2 = '' or c.name ilike $3 or c.email::text ilike $3 or c.company_name ilike $3
               or c.phone ilike $3 or ($4::text is not null and c.phone like $4)
               or exists (select 1 from contact_tags ct join tags t on t.id = ct.tag_id
                           where ct.contact_id = c.id and t.name::text ilike $3))
        order by c.date_added desc, c.id
        limit $5 offset $6`,
      [actor.locationId, term, pattern, phonePattern, pageSize, (page - 1) * pageSize],
    );
    return { rows: result.rows.map(toSummary), total: result.rows[0]?.total ?? 0, page, pageSize };
  });
}

/** Names for a "choose a contact" list, alphabetical. */
export async function listContactOptions(db: Db, actor: Actor): Promise<{ id: string; label: string }[]> {
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select id, coalesce(name, email::text, phone, '(no name)') as label
         from contacts where location_id = $1 and deleted_at is null
        order by lower(coalesce(name, email::text, phone, '')), id
        limit 2000`,
      [actor.locationId],
    );
    return result.rows;
  });
}

export async function getContact(db: Db, actor: Actor, id: string): Promise<Contact | null> {
  if (!isId(id)) return null;
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select ${SUMMARY_COLUMNS}, c.first_name, c.last_name, c.type, c.source, c.assigned_to, c.address1, c.city,
              c.state, c.postal_code, c.country, c.website, c.timezone, c.date_of_birth::text as date_of_birth
         from contacts c
        where c.id = $1 and c.location_id = $2 and c.deleted_at is null`,
      [id, actor.locationId],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      ...toSummary(row),
      firstName: row.first_name,
      lastName: row.last_name,
      type: row.type,
      source: row.source,
      assignedTo: row.assigned_to,
      address1: row.address1,
      city: row.city,
      state: row.state,
      postalCode: row.postal_code,
      country: row.country,
      website: row.website,
      timezone: row.timezone,
      dateOfBirth: row.date_of_birth,
    };
  });
}

export async function createContact(db: Db, actor: Actor, input: ContactInput): Promise<string> {
  const values = clean(input);
  const columns = Object.keys(values);
  return db.withUser(actor.userId, async (client) => {
    await refuseDuplicate(client, actor, values, null);
    const result = await client.query(
      `insert into contacts (location_id, ${columns.join(", ")})
       values ($1, ${columns.map((_, i) => `$${i + 2}`).join(", ")}) returning id`,
      [actor.locationId, ...Object.values(values)],
    );
    return result.rows[0].id as string;
  });
}

export async function updateContact(db: Db, actor: Actor, id: string, input: ContactInput): Promise<void> {
  if (!isId(id)) throw new ContactError("That contact was not found.");
  const values = clean(input);
  const columns = Object.keys(values);
  await db.withUser(actor.userId, async (client) => {
    await refuseDuplicate(client, actor, values, id);
    const result = await client.query(
      `update contacts set ${columns.map((column, i) => `${column} = $${i + 3}`).join(", ")}
        where id = $1 and location_id = $2 and deleted_at is null`,
      [id, actor.locationId, ...Object.values(values)],
    );
    if (!result.rowCount) throw new ContactError("That contact was not found.");
  });
}

async function touch(
  db: Db,
  actor: Actor,
  id: string,
  sql: string,
  params: unknown[] = [],
): Promise<void> {
  if (!isId(id)) throw new ContactError("That contact was not found.");
  await db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `update contacts set ${sql} where id = $1 and location_id = $2 and deleted_at is null`,
      [id, actor.locationId, ...params],
    );
    if (!result.rowCount) throw new ContactError("That contact was not found.");
  });
}

/** Stop or allow all outgoing messages and calls to this person. */
export const setDnd = (db: Db, actor: Actor, id: string, dnd: boolean) => touch(db, actor, id, "dnd = $3", [dnd]);

/** Removes the contact from every screen. The row is kept so it can be restored. */
export const deleteContact = (db: Db, actor: Actor, id: string) => touch(db, actor, id, "deleted_at = now()");

// ---------------------------------------------------------------- tags

export async function addTag(db: Db, actor: Actor, contactId: string, rawName: string): Promise<void> {
  const name = rawName.trim().toLowerCase();
  if (!name) throw new ContactError("Type a tag first.");
  if (name.length > 100) throw new ContactError("That tag is too long.");
  if (!isId(contactId)) throw new ContactError("That contact was not found.");
  await db.withUser(actor.userId, async (client) => {
    await client.query(
      "insert into tags (location_id, name) values ($1, $2) on conflict (location_id, name) do nothing",
      [actor.locationId, name],
    );
    const result = await client.query(
      `insert into contact_tags (contact_id, tag_id, location_id)
       select c.id, t.id, c.location_id
         from contacts c, tags t
        where c.id = $1 and c.location_id = $2 and c.deleted_at is null
          and t.location_id = $2 and t.name = $3::citext
       on conflict do nothing
       returning 1`,
      [contactId, actor.locationId, name],
    );
    if (!result.rowCount) {
      const exists = await client.query("select 1 from contacts where id = $1 and location_id = $2", [
        contactId,
        actor.locationId,
      ]);
      if (!exists.rowCount) throw new ContactError("That contact was not found.");
    }
  });
}

export async function removeTag(db: Db, actor: Actor, contactId: string, name: string): Promise<void> {
  if (!isId(contactId)) return;
  await db.withUser(actor.userId, (client) =>
    client.query(
      `delete from contact_tags ct using tags t
        where t.id = ct.tag_id and ct.contact_id = $1 and ct.location_id = $2 and t.name = $3::citext`,
      [contactId, actor.locationId, name.trim()],
    ),
  );
}

// --------------------------------------------------------------- notes

export type Note = { id: string; body: string; author: string | null; dateAdded: Date };

export async function listNotes(db: Db, actor: Actor, contactId: string): Promise<Note[]> {
  if (!isId(contactId)) return [];
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select n.id, n.body, u.name as author, n.date_added
         from notes n left join users u on u.id = n.user_id
        where n.contact_id = $1 and n.location_id = $2
        order by n.date_added desc`,
      [contactId, actor.locationId],
    );
    return result.rows.map((row) => ({ id: row.id, body: row.body, author: row.author, dateAdded: row.date_added }));
  });
}

export async function addNote(db: Db, actor: Actor, contactId: string, rawBody: string): Promise<void> {
  const body = rawBody.trim();
  if (!body) throw new ContactError("Write the note first.");
  if (!isId(contactId)) throw new ContactError("That contact was not found.");
  await db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `insert into notes (location_id, contact_id, user_id, body)
       select c.location_id, c.id, $3, $4 from contacts c
        where c.id = $1 and c.location_id = $2 and c.deleted_at is null
       returning 1`,
      [contactId, actor.locationId, actor.userId, body],
    );
    if (!result.rowCount) throw new ContactError("That contact was not found.");
  });
}

export async function deleteNote(db: Db, actor: Actor, noteId: string): Promise<void> {
  if (!isId(noteId)) return;
  await db.withUser(actor.userId, (client) =>
    client.query("delete from notes where id = $1 and location_id = $2", [noteId, actor.locationId]),
  );
}

// --------------------------------------------------------------- tasks

export type Task = { id: string; title: string; body: string | null; dueDate: Date | null; completed: boolean };

export async function listTasks(db: Db, actor: Actor, contactId: string): Promise<Task[]> {
  if (!isId(contactId)) return [];
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select id, title, body, due_date, completed from tasks
        where contact_id = $1 and location_id = $2
        order by completed, due_date nulls last, date_added`,
      [contactId, actor.locationId],
    );
    return result.rows.map((row) => ({
      id: row.id,
      title: row.title,
      body: row.body,
      dueDate: row.due_date,
      completed: row.completed,
    }));
  });
}

export async function addTask(
  db: Db,
  actor: Actor,
  contactId: string,
  input: { title: string; body?: string; dueDate?: string },
  timeZone = "America/Chicago",
): Promise<void> {
  const title = input.title.trim();
  if (!title) throw new ContactError("Give the task a title.");
  if (!isId(contactId)) throw new ContactError("That contact was not found.");
  // The due time is what the clock on the wall says at the business.
  const due = input.dueDate?.trim() ? zonedToUtc(input.dueDate, timeZone) : null;
  if (input.dueDate?.trim() && !due) throw new ContactError("That due date does not look right.");
  await db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `insert into tasks (location_id, contact_id, title, body, due_date, assigned_to)
       select c.location_id, c.id, $3, $4, $5, $6 from contacts c
        where c.id = $1 and c.location_id = $2 and c.deleted_at is null
       returning 1`,
      [contactId, actor.locationId, title, blankToNull(input.body), due, actor.userId],
    );
    if (!result.rowCount) throw new ContactError("That contact was not found.");
  });
}

export async function setTaskCompleted(db: Db, actor: Actor, taskId: string, completed: boolean): Promise<void> {
  if (!isId(taskId)) return;
  await db.withUser(actor.userId, (client) =>
    client.query("update tasks set completed = $3 where id = $1 and location_id = $2", [
      taskId,
      actor.locationId,
      completed,
    ]),
  );
}

export async function deleteTask(db: Db, actor: Actor, taskId: string): Promise<void> {
  if (!isId(taskId)) return;
  await db.withUser(actor.userId, (client) =>
    client.query("delete from tasks where id = $1 and location_id = $2", [taskId, actor.locationId]),
  );
}

// ------------------------------------------------------------ activity

export type Activity = { id: string; label: string; detail: string | null; by: string | null; at: Date };

const ACTIVITY_LABELS: Record<string, string> = {
  ContactCreate: "Contact created",
  ContactUpdate: "Details changed",
  ContactDndUpdate: "Do not disturb changed",
  ContactTagUpdate: "Tags changed",
  NoteCreate: "Note added",
  NoteUpdate: "Note changed",
  NoteDelete: "Note deleted",
  TaskCreate: "Task added",
  TaskUpdate: "Task changed",
  TaskComplete: "Task completed",
  TaskDelete: "Task deleted",
};

/** What happened to this contact, newest first, from the permanent event log. */
export async function listActivity(db: Db, actor: Actor, contactId: string, limit = 50): Promise<Activity[]> {
  if (!isId(contactId)) return [];
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select e.id::text, e.type, e.occurred_at, u.name as by,
              coalesce(e.payload -> 'new' ->> 'title', e.payload -> 'old' ->> 'title') as title
         from events e left join users u on u.id = e.actor_id
        where e.location_id = $2
          and exists (select 1 from contacts c where c.id = $1 and c.location_id = $2)
          -- An import logs every record it brings in; only "created" is history.
          and (e.payload ->> 'imported' is null or e.type = 'ContactCreate')
          and ((e.object_table in ('contacts', 'contact_tags') and e.object_id = $1)
            or (e.object_table in ('notes', 'tasks')
                and coalesce(e.payload -> 'new' ->> 'contact_id', e.payload -> 'old' ->> 'contact_id') = $1::text))
        order by e.occurred_at desc, e.id desc
        limit $3`,
      [contactId, actor.locationId, limit],
    );
    return result.rows.map((row) => ({
      id: row.id,
      label: ACTIVITY_LABELS[row.type] ?? row.type,
      detail: row.title,
      by: row.by,
      at: row.occurred_at,
    }));
  });
}
