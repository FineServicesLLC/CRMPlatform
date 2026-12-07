import { ContactError, isId, type Actor } from "./contacts";
import type { Db } from "./db";
import { addDays, dayKey, zonedToUtc } from "./format";

/**
 * Every task in the business on one screen, whichever contact it belongs to.
 *
 * Runs as the person in `actor`, so the database's row level security decides
 * which tasks they can reach, the same as on a contact's own page.
 */

export const TASK_FILTERS = ["open", "overdue", "today", "done", "all"] as const;
export type TaskFilter = (typeof TASK_FILTERS)[number];

export type TaskRow = {
  id: string;
  title: string;
  body: string | null;
  dueDate: Date | null;
  completed: boolean;
  contactId: string | null;
  contactName: string | null;
  assignedTo: string | null;
};

export type TaskCounts = { open: number; overdue: number; today: number; done: number };

/** Start of today and of tomorrow at the business, as moments. */
export function dayBounds(now: Date, timeZone: string): { start: Date; end: Date } {
  const today = dayKey(now, timeZone);
  return { start: zonedToUtc(today, timeZone)!, end: zonedToUtc(addDays(today, 1), timeZone)! };
}

const WHERE: Record<TaskFilter, string> = {
  open: "not t.completed",
  // Overdue means the time has passed, not just the day.
  overdue: "not t.completed and t.due_date < $2",
  today: "not t.completed and t.due_date >= $3 and t.due_date < $4",
  done: "t.completed",
  all: "true",
};

export async function listAllTasks(
  db: Db,
  actor: Actor,
  options: { filter?: string; search?: string; timeZone: string; now?: Date },
): Promise<{ rows: TaskRow[]; counts: TaskCounts; filter: TaskFilter }> {
  const filter = (TASK_FILTERS as readonly string[]).includes(options.filter ?? "")
    ? (options.filter as TaskFilter)
    : "open";
  const now = options.now ?? new Date();
  const { start, end } = dayBounds(now, options.timeZone);
  const search = options.search?.trim() ?? "";
  return db.withUser(actor.userId, async (client) => {
    const counts = await client.query(
      `select count(*) filter (where not t.completed)::int as open,
              count(*) filter (where not t.completed and t.due_date < $2)::int as overdue,
              count(*) filter (where not t.completed and t.due_date >= $3 and t.due_date < $4)::int as today,
              count(*) filter (where t.completed)::int as done
         from tasks t where t.location_id = $1`,
      [actor.locationId, now, start, end],
    );
    const result = await client.query(
      `select t.id, t.title, t.body, t.due_date, t.completed, t.contact_id, t.assigned_to,
              coalesce(c.name, c.company_name, c.email::text, c.phone) as contact_name
         from tasks t left join contacts c on c.id = t.contact_id
        where t.location_id = $1 and ${WHERE[filter]}
          and ($2::timestamptz is not null and $3::timestamptz is not null and $4::timestamptz is not null)
          and ($5 = '' or t.title ilike '%' || $5 || '%' or c.name ilike '%' || $5 || '%')
        order by t.completed, t.due_date nulls last, t.date_added
        limit 500`,
      [actor.locationId, now, start, end, search.replace(/[%_\\]/g, "\\$&")],
    );
    return {
      filter,
      counts: counts.rows[0] as TaskCounts,
      rows: result.rows.map((row) => ({
        id: row.id,
        title: row.title,
        body: row.body,
        dueDate: row.due_date,
        completed: row.completed,
        contactId: row.contact_id,
        contactName: row.contact_name,
        assignedTo: row.assigned_to,
      })),
    };
  });
}

/** A new task from the all-tasks screen. The contact is optional there. */
export async function createTask(
  db: Db,
  actor: Actor,
  input: { title: string; body?: string; dueDate?: string; contactId?: string },
  timeZone: string,
): Promise<void> {
  const title = input.title.trim();
  if (!title) throw new ContactError("Give the task a title.");
  const due = input.dueDate?.trim() ? zonedToUtc(input.dueDate, timeZone) : null;
  if (input.dueDate?.trim() && !due) throw new ContactError("That due date does not look right.");
  const contactId = input.contactId?.trim() || null;
  if (contactId && !isId(contactId)) throw new ContactError("That contact was not found.");
  await db.withUser(actor.userId, async (client) => {
    if (contactId) {
      const found = await client.query(
        "select 1 from contacts where id = $1 and location_id = $2 and deleted_at is null",
        [contactId, actor.locationId],
      );
      if (!found.rowCount) throw new ContactError("That contact was not found.");
    }
    await client.query(
      `insert into tasks (location_id, contact_id, title, body, due_date, assigned_to)
       values ($1, $2, $3, $4, $5, $6)`,
      [actor.locationId, contactId, title, input.body?.trim() || null, due, actor.userId],
    );
  });
}

/** Names for the "which contact" pickers, most recently added first. */
export async function contactChoices(db: Db, actor: Actor): Promise<{ id: string; label: string }[]> {
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select id, coalesce(name, company_name, email::text, phone, 'No name') as label
         from contacts where location_id = $1 and deleted_at is null
        order by lower(coalesce(name, company_name, email::text, phone, '')) limit 2000`,
      [actor.locationId],
    );
    return result.rows as { id: string; label: string }[];
  });
}
