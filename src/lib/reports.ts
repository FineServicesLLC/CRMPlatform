import type { Actor } from "./contacts";
import type { Db } from "./db";
import { addDays, dayKey, zonedToUtc } from "./format";

/**
 * Reporting: what came in and what came of it over a stretch of days. Read as
 * the signed-in person, so it only ever counts what they are allowed to see.
 */

export const REPORT_RANGES = [7, 30, 90, 365] as const;
export type ReportRange = (typeof REPORT_RANGES)[number];

export type Report = {
  days: ReportRange;
  from: Date;
  to: Date;
  leads: { count: number; previous: number };
  /** One entry per day (up to 30 days) or per week, oldest first, gaps filled with zero. */
  leadsOverTime: { start: string; count: number }[];
  bucket: "day" | "week";
  sources: { source: string; leads: number; opportunities: number; won: number; wonValue: number }[];
  opportunities: { created: number; won: number; wonValue: number; lost: number };
  appointments: { booked: number; showed: number; noShow: number; cancelled: number };
  tasksCompleted: number;
};

export function readRange(value: string | undefined): ReportRange {
  const days = Number(value);
  return (REPORT_RANGES as readonly number[]).includes(days) ? (days as ReportRange) : 30;
}

export async function getReport(
  db: Db,
  actor: Actor,
  options: { days: ReportRange; timeZone: string; now?: Date },
): Promise<Report> {
  const { days, timeZone } = options;
  const now = options.now ?? new Date();
  // Whole days at the business, ending with today.
  const today = dayKey(now, timeZone);
  const firstDay = addDays(today, -(days - 1));
  const from = zonedToUtc(firstDay, timeZone)!;
  const to = zonedToUtc(addDays(today, 1), timeZone)!;
  const before = zonedToUtc(addDays(firstDay, -days), timeZone)!;
  const bucket = days <= 30 ? "day" : "week";

  return db.withUser(actor.userId, async (client) => {
    const location = actor.locationId;
    const leads = await client.query(
      `select count(*) filter (where date_added >= $2 and date_added < $3)::int as count,
              count(*) filter (where date_added >= $4 and date_added < $2)::int as previous
         from contacts where location_id = $1 and deleted_at is null`,
      [location, from, to, before],
    );
    const perDay = await client.query(
      `select to_char(date_added at time zone $4, 'YYYY-MM-DD') as day, count(*)::int as count
         from contacts where location_id = $1 and deleted_at is null and date_added >= $2 and date_added < $3
        group by 1`,
      [location, from, to, timeZone],
    );
    const sources = await client.query(
      `select coalesce(nullif(btrim(c.source), ''), 'Not recorded') as source,
              count(distinct c.id)::int as leads,
              count(distinct o.id)::int as opportunities,
              count(distinct o.id) filter (where o.status = 'won')::int as won,
              coalesce(sum(o.monetary_value) filter (where o.status = 'won'), 0)::float as won_value
         from contacts c
         left join opportunities o on o.contact_id = c.id and o.deleted_at is null
        where c.location_id = $1 and c.deleted_at is null and c.date_added >= $2 and c.date_added < $3
        group by 1 order by leads desc, source limit 12`,
      [location, from, to],
    );
    const opportunities = await client.query(
      `select count(*) filter (where created_at >= $2 and created_at < $3)::int as created,
              count(*) filter (where status = 'won' and last_status_change_at >= $2 and last_status_change_at < $3)::int as won,
              coalesce(sum(monetary_value) filter (where status = 'won' and last_status_change_at >= $2 and last_status_change_at < $3), 0)::float as won_value,
              count(*) filter (where status = 'lost' and last_status_change_at >= $2 and last_status_change_at < $3)::int as lost
         from opportunities where location_id = $1 and deleted_at is null`,
      [location, from, to],
    );
    const appointments = await client.query(
      `select count(*)::int as booked,
              count(*) filter (where status = 'showed')::int as showed,
              count(*) filter (where status = 'noshow')::int as no_show,
              count(*) filter (where status = 'cancelled')::int as cancelled
         from appointments where location_id = $1 and start_time >= $2 and start_time < $3`,
      [location, from, to],
    );
    const tasks = await client.query(
      `select count(*)::int as done from events
        where location_id = $1 and type = 'TaskComplete' and occurred_at >= $2 and occurred_at < $3`,
      [location, from, to],
    );

    const counts = new Map<string, number>(perDay.rows.map((row) => [row.day as string, row.count as number]));
    const leadsOverTime: Report["leadsOverTime"] = [];
    const step = bucket === "day" ? 1 : 7;
    for (let start = firstDay; start <= today; start = addDays(start, step)) {
      let count = 0;
      for (let offset = 0; offset < step; offset += 1) count += counts.get(addDays(start, offset)) ?? 0;
      leadsOverTime.push({ start, count });
    }

    const o = opportunities.rows[0];
    const a = appointments.rows[0];
    return {
      days,
      from,
      to,
      leads: leads.rows[0],
      leadsOverTime,
      bucket,
      sources: sources.rows.map((row) => ({
        source: row.source,
        leads: row.leads,
        opportunities: row.opportunities,
        won: row.won,
        wonValue: row.won_value,
      })),
      opportunities: { created: o.created, won: o.won, wonValue: o.won_value, lost: o.lost },
      appointments: { booked: a.booked, showed: a.showed, noShow: a.no_show, cancelled: a.cancelled },
      tasksCompleted: tasks.rows[0].done,
    };
  });
}
