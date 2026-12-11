import { listAppointments, type Appointment } from "./calendar";
import type { Actor } from "./contacts";
import type { Db } from "./db";
import { dayBounds } from "./tasks";

/**
 * The numbers on the Dashboard, read as the signed-in person so they only
 * ever count what that person is allowed to see.
 */

export type StageTotal = { id: string; name: string; count: number; value: number };

export type Dashboard = {
  leads: { last7: number; last30: number; previous30: number };
  pipeline: { name: string | null; openCount: number; openValue: number; stages: StageTotal[] };
  won: { count: number; value: number };
  lost: { count: number };
  /** Open opportunities still sitting in the first stage: nobody has moved them yet. */
  unworked: { count: number; value: number };
  tasks: { overdue: number; today: number; open: number };
  upcoming: Appointment[];
  recentLeads: { id: string; name: string; source: string | null; dateAdded: Date }[];
  /** The oldest few open opportunities still in the first stage: the people to call back first. */
  waiting: WaitingLead[];
};

export type WaitingLead = {
  id: string;
  name: string;
  value: number;
  contactId: string;
  contactName: string;
  phone: string | null;
  since: Date;
};

const DAY = 86400000;

export async function getDashboard(db: Db, actor: Actor, timeZone: string, now: Date = new Date()): Promise<Dashboard> {
  const { start, end } = dayBounds(now, timeZone);
  const numbers = await db.withUser(actor.userId, async (client) => {
    const location = [actor.locationId];
    const leads = await client.query(
      `select count(*) filter (where date_added >= $2)::int as last7,
              count(*) filter (where date_added >= $3)::int as last30,
              count(*) filter (where date_added >= $4 and date_added < $3)::int as previous30
         from contacts where location_id = $1 and deleted_at is null`,
      [...location, new Date(now.getTime() - 7 * DAY), new Date(now.getTime() - 30 * DAY), new Date(now.getTime() - 60 * DAY)],
    );
    // The pipeline shown is the one with the most open opportunities.
    const pipeline = await client.query(
      `select p.id, p.name from pipelines p
         left join opportunities o on o.pipeline_id = p.id and o.status = 'open' and o.deleted_at is null
        where p.location_id = $1 group by p.id, p.name, p.date_added
        order by count(o.id) desc, p.date_added limit 1`,
      location,
    );
    const pipelineId = pipeline.rows[0]?.id ?? null;
    const stages = await client.query(
      `select s.id, s.name, count(o.id)::int as count, coalesce(sum(o.monetary_value), 0)::float as value
         from pipeline_stages s
         left join opportunities o on o.pipeline_stage_id = s.id and o.status = 'open' and o.deleted_at is null
        where s.location_id = $1 and s.pipeline_id = $2
        group by s.id, s.name, s.position order by s.position`,
      [...location, pipelineId],
    );
    const outcomes = await client.query(
      `select count(*) filter (where status = 'won')::int as won_count,
              coalesce(sum(monetary_value) filter (where status = 'won'), 0)::float as won_value,
              count(*) filter (where status = 'lost')::int as lost_count
         from opportunities
        where location_id = $1 and deleted_at is null and last_status_change_at >= $2`,
      [...location, new Date(now.getTime() - 30 * DAY)],
    );
    const tasks = await client.query(
      `select count(*) filter (where due_date < $2)::int as overdue,
              count(*) filter (where due_date >= $3 and due_date < $4)::int as today,
              count(*)::int as open
         from tasks where location_id = $1 and not completed`,
      [...location, now, start, end],
    );
    const recent = await client.query(
      `select id, coalesce(name, company_name, email::text, phone, 'No name') as name, source, date_added
         from contacts where location_id = $1 and deleted_at is null
        order by date_added desc limit 6`,
      location,
    );
    const firstStage = stages.rows[0]?.id ?? null;
    const waiting = firstStage
      ? await client.query(
          `select o.id, o.name, o.monetary_value::float8 as value, o.contact_id,
                  coalesce(c.name, c.phone, 'No name') as contact_name, c.phone, o.created_at
             from opportunities o join contacts c on c.id = o.contact_id
            where o.location_id = $1 and o.pipeline_stage_id = $2 and o.status = 'open'
              and o.deleted_at is null and c.deleted_at is null
            order by o.created_at limit 3`,
          [...location, firstStage],
        )
      : { rows: [] };
    return { leads, pipeline, stages, outcomes, tasks, recent, waiting };
  });

  const stages = numbers.stages.rows as StageTotal[];
  const upcoming = (await listAppointments(db, actor, { from: now, to: new Date(now.getTime() + 14 * DAY) }))
    .filter((entry) => entry.status === "confirmed" || entry.status === "new")
    .slice(0, 6);

  return {
    leads: numbers.leads.rows[0],
    pipeline: {
      name: numbers.pipeline.rows[0]?.name ?? null,
      openCount: stages.reduce((sum, stage) => sum + stage.count, 0),
      openValue: stages.reduce((sum, stage) => sum + stage.value, 0),
      stages,
    },
    won: { count: numbers.outcomes.rows[0].won_count, value: numbers.outcomes.rows[0].won_value },
    lost: { count: numbers.outcomes.rows[0].lost_count },
    unworked: { count: stages[0]?.count ?? 0, value: stages[0]?.value ?? 0 },
    tasks: numbers.tasks.rows[0],
    upcoming,
    recentLeads: numbers.recent.rows.map((row) => ({
      id: row.id,
      name: row.name,
      source: row.source,
      dateAdded: row.date_added,
    })),
    waiting: numbers.waiting.rows.map((row) => ({
      id: row.id,
      name: row.name,
      value: row.value,
      contactId: row.contact_id,
      contactName: row.contact_name,
      phone: row.phone,
      since: row.created_at,
    })),
  };
}
