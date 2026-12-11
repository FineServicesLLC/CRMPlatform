import type { Actor } from "./contacts";
import type { Db } from "./db";
import type { FormQuestion } from "./facebook-leads";

/**
 * What an outside helper can read with a key. Everything here is read-only
 * and runs as the person who made the key, so it can never show more than
 * that person sees on screen.
 */

export type ApiLead = {
  id: string;
  name: string | null;
  email: string | null;
  phone: string | null;
  source: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  tags: string[];
  dateAdded: Date;
  lastActivity: Date | null;
  /** The newest job for this person, if any. */
  opportunity: { id: string; name: string; status: string; stage: string; value: number } | null;
  /** Answers from the Facebook lead form, when the lead came from one. */
  formAnswers: Record<string, string> | null;
};

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/**
 * Facebook sends answers as [{name, values: [..]}]; flattened to question ->
 * answer. A multiple-choice answer arrives as the choice's key ("o2"), so it
 * is swapped for the choice's words when the form's questions were saved.
 */
function answers(details: unknown): Record<string, string> | null {
  const fields = (details as { field_data?: unknown } | null)?.field_data;
  if (!Array.isArray(fields)) return null;
  const questions = (details as { form_questions?: unknown }).form_questions;
  const asked = new Map(
    (Array.isArray(questions) ? (questions as FormQuestion[]) : []).map((question) => [String(question?.key ?? ""), question]),
  );
  const out: Record<string, string> = {};
  for (const field of fields) {
    const name = (field as { name?: unknown }).name;
    const values = (field as { values?: unknown }).values;
    if (typeof name !== "string" || !Array.isArray(values)) continue;
    const question = asked.get(name);
    const words = new Map((question?.options ?? []).map((option) => [String(option.key ?? ""), String(option.value ?? "")]));
    out[name] = values.map((value) => words.get(String(value)) || String(value)).join(", ");
  }
  return out;
}

/** Newest contacts first. `since` keeps only those added at or after that moment. */
export async function listLeads(
  db: Db,
  actor: Actor,
  options: { since?: Date | null; limit?: number } = {},
): Promise<ApiLead[]> {
  const limit = clamp(Math.trunc(options.limit ?? 50) || 50, 1, 200);
  const rows = await db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select c.id, coalesce(c.name, c.company_name) as name, c.email::text as email, c.phone, c.source,
              c.city, c.state, c.postal_code, c.date_added, c.last_activity,
              coalesce((select array_agg(t.name::text order by t.name)
                          from contact_tags ct join tags t on t.id = ct.tag_id
                         where ct.contact_id = c.id), '{}') as tags,
              o.id as opp_id, o.name as opp_name, o.status::text as opp_status, s.name as opp_stage,
              o.monetary_value::float as opp_value
         from contacts c
         left join lateral (
           select * from opportunities o
            where o.contact_id = c.id and o.deleted_at is null
            order by o.created_at desc limit 1) o on true
         left join pipeline_stages s on s.id = o.pipeline_stage_id
        where c.location_id = $1 and c.deleted_at is null
          and ($2::timestamptz is null or c.date_added >= $2)
        order by c.date_added desc
        limit $3`,
      [actor.locationId, options.since ?? null, limit],
    );
    return result.rows;
  });
  if (!rows.length) return [];

  // Form answers sit in a table signed-in people cannot read directly, so
  // they are fetched as the system, but only for the contacts the key's
  // maker was just allowed to see, and only inside their business.
  const forms = await db.asSystem(async (client) => {
    const result = await client.query(
      `select distinct on (contact_id) contact_id, details from facebook_leads
        where location_id = $1 and contact_id = any($2::uuid[])
        order by contact_id, received_at desc`,
      [actor.locationId, rows.map((row) => row.id)],
    );
    return new Map(result.rows.map((row) => [row.contact_id as string, row.details]));
  });

  return rows.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      phone: row.phone,
      source: row.source,
      city: row.city,
      state: row.state,
      postalCode: row.postal_code,
      tags: row.tags,
      dateAdded: row.date_added,
      lastActivity: row.last_activity,
      opportunity: row.opp_id
        ? { id: row.opp_id, name: row.opp_name, status: row.opp_status, stage: row.opp_stage, value: row.opp_value }
        : null,
      formAnswers: answers(forms.get(row.id)),
  }));
}

export type ApiPipeline = {
  id: string;
  name: string;
  stages: { id: string; name: string; openCount: number; openValue: number }[];
  opportunities: {
    id: string;
    name: string;
    contactId: string;
    contact: string | null;
    stage: string;
    status: string;
    value: number;
    source: string | null;
    createdAt: Date;
    lastStageChangeAt: Date;
    lastStatusChangeAt: Date;
  }[];
};

/** Every pipeline with its stages and its jobs (all statuses, newest first, up to 500 each). */
export async function listPipelinesWithJobs(db: Db, actor: Actor): Promise<ApiPipeline[]> {
  return db.withUser(actor.userId, async (client) => {
    const pipelines = await client.query(
      "select id, name from pipelines where location_id = $1 order by date_added",
      [actor.locationId],
    );
    const out: ApiPipeline[] = [];
    for (const pipeline of pipelines.rows) {
      const stages = await client.query(
        `select s.id, s.name, count(o.id)::int as open_count, coalesce(sum(o.monetary_value), 0)::float as open_value
           from pipeline_stages s
           left join opportunities o on o.pipeline_stage_id = s.id and o.status = 'open' and o.deleted_at is null
          where s.pipeline_id = $1 and s.location_id = $2
          group by s.id, s.name, s.position order by s.position`,
        [pipeline.id, actor.locationId],
      );
      const jobs = await client.query(
        `select o.id, o.name, o.contact_id, coalesce(c.name, c.company_name) as contact, s.name as stage,
                o.status::text as status, o.monetary_value::float as value, o.source,
                o.created_at, o.last_stage_change_at, o.last_status_change_at
           from opportunities o
           join pipeline_stages s on s.id = o.pipeline_stage_id
           join contacts c on c.id = o.contact_id
          where o.pipeline_id = $1 and o.location_id = $2 and o.deleted_at is null
          order by o.created_at desc limit 500`,
        [pipeline.id, actor.locationId],
      );
      out.push({
        id: pipeline.id,
        name: pipeline.name,
        stages: stages.rows.map((row) => ({ id: row.id, name: row.name, openCount: row.open_count, openValue: row.open_value })),
        opportunities: jobs.rows.map((row) => ({
          id: row.id,
          name: row.name,
          contactId: row.contact_id,
          contact: row.contact,
          stage: row.stage,
          status: row.status,
          value: row.value,
          source: row.source,
          createdAt: row.created_at,
          lastStageChangeAt: row.last_stage_change_at,
          lastStatusChangeAt: row.last_status_change_at,
        })),
      });
    }
    return out;
  });
}
