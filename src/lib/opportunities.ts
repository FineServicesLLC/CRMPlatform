import type { Db } from "./db";
import { isId, type Actor } from "./contacts";

/**
 * Pipelines and the opportunities that move through their stages. Runs as
 * the signed-in person, so row level security applies (a rep limited to
 * assigned records sees only their own opportunities).
 */

export class OpportunityError extends Error {}

export const STATUSES = ["open", "won", "lost", "abandoned"] as const;
export type Status = (typeof STATUSES)[number];

export type Stage = { id: string; name: string; position: number };
export type Pipeline = { id: string; name: string; stages: Stage[] };

export type Opportunity = {
  id: string;
  name: string;
  contactId: string;
  contactName: string | null;
  /** The contact's phone, so a card can offer Call. */
  contactPhone: string | null;
  pipelineId: string;
  stageId: string;
  status: Status;
  value: number;
  source: string | null;
  createdAt: Date;
};

export type BoardColumn = Stage & { opportunities: Opportunity[]; count: number; total: number };

export type OpportunityInput = {
  name: string;
  contactId: string;
  pipelineId: string;
  stageId: string;
  status?: string;
  value?: string;
  source?: string;
};

const NOT_FOUND = "That opportunity was not found.";

export async function listPipelines(db: Db, actor: Actor): Promise<Pipeline[]> {
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select p.id, p.name,
              coalesce(json_agg(json_build_object('id', s.id, 'name', s.name, 'position', s.position)
                                order by s.position) filter (where s.id is not null), '[]') as stages
         from pipelines p left join pipeline_stages s on s.pipeline_id = p.id
        where p.location_id = $1
        group by p.id
        order by p.date_added, p.id`,
      [actor.locationId],
    );
    return result.rows.map((row) => ({ id: row.id, name: row.name, stages: row.stages }));
  });
}

/** Admins only (the database enforces it). Stages are kept in the order given. */
export async function createPipeline(db: Db, actor: Actor, rawName: string, rawStages: string[]): Promise<string> {
  const name = rawName.trim();
  const stages = rawStages.map((stage) => stage.trim()).filter(Boolean);
  if (!name) throw new OpportunityError("Give the pipeline a name.");
  if (stages.length === 0) throw new OpportunityError("Add at least one stage.");
  if (new Set(stages.map((stage) => stage.toLowerCase())).size !== stages.length) {
    throw new OpportunityError("Two stages have the same name.");
  }
  return db.withUser(actor.userId, async (client) => {
    const admin = await client.query("select public.is_location_admin($1) as ok", [actor.locationId]);
    if (!admin.rows[0].ok) throw new OpportunityError("Only an admin can change pipelines.");
    const pipeline = await client.query("insert into pipelines (location_id, name) values ($1, $2) returning id", [
      actor.locationId,
      name,
    ]);
    const id = pipeline.rows[0].id as string;
    await client.query(
      `insert into pipeline_stages (location_id, pipeline_id, name, position)
       select $1, $2, stage, position - 1 from unnest($3::text[]) with ordinality as t(stage, position)`,
      [actor.locationId, id, stages],
    );
    return id;
  });
}

const OPPORTUNITY_SELECT = `
  select o.id, o.name, o.contact_id, c.name as contact_name, c.phone as contact_phone, o.pipeline_id, o.pipeline_stage_id, o.status,
         o.monetary_value::float8 as value, o.source, o.created_at
    from opportunities o join contacts c on c.id = o.contact_id`;
// Every read also requires c.deleted_at is null: deleting a contact hides its opportunities.

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const toOpportunity = (row: any): Opportunity => ({
  id: row.id,
  name: row.name,
  contactId: row.contact_id,
  contactName: row.contact_name,
  contactPhone: row.contact_phone ?? null,
  pipelineId: row.pipeline_id,
  stageId: row.pipeline_stage_id,
  status: row.status,
  value: row.value,
  source: row.source,
  createdAt: row.created_at,
});

/**
 * One pipeline as columns. Each column's count and total cover every
 * opportunity in the stage, whatever its status, as the familiar board does.
 */
export async function getBoard(
  db: Db,
  actor: Actor,
  pipelineId: string,
  options: { search?: string } = {},
): Promise<{ pipeline: Pipeline; columns: BoardColumn[]; count: number } | null> {
  if (!isId(pipelineId)) return null;
  const pipeline = (await listPipelines(db, actor)).find((candidate) => candidate.id === pipelineId);
  if (!pipeline) return null;
  const term = (options.search ?? "").trim();
  const pattern = `%${term.replace(/[\\%_]/g, "\\$&")}%`;

  const rows = await db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `${OPPORTUNITY_SELECT}
        where o.location_id = $1 and o.pipeline_id = $2 and o.deleted_at is null and c.deleted_at is null
          and ($3 = '' or o.name ilike $4 or c.name ilike $4)
        order by o.created_at desc, o.id`,
      [actor.locationId, pipelineId, term, pattern],
    );
    return result.rows.map(toOpportunity);
  });

  const columns = pipeline.stages.map((stage) => {
    const opportunities = rows.filter((row) => row.stageId === stage.id);
    return {
      ...stage,
      opportunities,
      count: opportunities.length,
      total: opportunities.reduce((sum, row) => sum + row.value, 0),
    };
  });
  return { pipeline, columns, count: rows.length };
}

export async function getOpportunity(db: Db, actor: Actor, id: string): Promise<Opportunity | null> {
  if (!isId(id)) return null;
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `${OPPORTUNITY_SELECT} where o.id = $1 and o.location_id = $2 and o.deleted_at is null and c.deleted_at is null`,
      [id, actor.locationId],
    );
    return result.rows[0] ? toOpportunity(result.rows[0]) : null;
  });
}

function clean(input: OpportunityInput) {
  const name = input.name.trim();
  if (!name) throw new OpportunityError("Give the opportunity a name.");
  if (!isId(input.contactId)) throw new OpportunityError("Choose the contact this is for.");
  if (!isId(input.pipelineId) || !isId(input.stageId)) throw new OpportunityError("Choose a pipeline and a stage.");
  const status = (input.status?.trim() || "open") as Status;
  if (!STATUSES.includes(status)) throw new OpportunityError("Choose a status.");
  const typedValue = (input.value ?? "").replace(/[$,\s]/g, "");
  const value = typedValue === "" ? 0 : Number(typedValue);
  if (!Number.isFinite(value) || value < 0 || value >= 1e12) throw new OpportunityError("The value should be an amount like 2500.");
  return {
    name,
    contact_id: input.contactId,
    pipeline_id: input.pipelineId,
    pipeline_stage_id: input.stageId,
    status,
    monetary_value: Math.round(value * 100) / 100,
    source: input.source?.trim() || null,
  };
}

/** Turns the database's "stage is not in that pipeline" into plain words. */
async function plainly<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "23514") throw new OpportunityError("That stage is not part of that pipeline.");
    if (code === "23503") throw new OpportunityError("That pipeline or stage no longer exists.");
    throw error;
  }
}

export async function createOpportunity(db: Db, actor: Actor, input: OpportunityInput): Promise<string> {
  const values = clean(input);
  return plainly(() =>
    db.withUser(actor.userId, async (client) => {
      // The contact, pipeline and stage must all be this business's own.
      const result = await client.query(
        `insert into opportunities
           (location_id, name, contact_id, pipeline_id, pipeline_stage_id, status, monetary_value, source)
         select c.location_id, $3, c.id, p.id, $5, $6, $7, $8
           from contacts c, pipelines p
          where c.id = $2 and c.location_id = $1 and c.deleted_at is null
            and p.id = $4 and p.location_id = $1
         returning id`,
        [
          actor.locationId,
          values.contact_id,
          values.name,
          values.pipeline_id,
          values.pipeline_stage_id,
          values.status,
          values.monetary_value,
          values.source,
        ],
      );
      if (!result.rowCount) throw new OpportunityError("That contact or pipeline was not found.");
      return result.rows[0].id as string;
    }),
  );
}

export async function updateOpportunity(db: Db, actor: Actor, id: string, input: OpportunityInput): Promise<void> {
  if (!isId(id)) throw new OpportunityError(NOT_FOUND);
  const values = clean(input);
  await plainly(() =>
    db.withUser(actor.userId, async (client) => {
      const result = await client.query(
        `update opportunities o
            set name = $3, pipeline_id = p.id, pipeline_stage_id = $5, status = $6, monetary_value = $7, source = $8
           from pipelines p
          where o.id = $1 and o.location_id = $2 and o.deleted_at is null
            and p.id = $4 and p.location_id = $2`,
        [
          id,
          actor.locationId,
          values.name,
          values.pipeline_id,
          values.pipeline_stage_id,
          values.status,
          values.monetary_value,
          values.source,
        ],
      );
      if (!result.rowCount) throw new OpportunityError(NOT_FOUND);
    }),
  );
}

/** Moves a card to another stage of the same pipeline. */
export async function moveOpportunity(db: Db, actor: Actor, id: string, stageId: string): Promise<void> {
  if (!isId(id) || !isId(stageId)) throw new OpportunityError(NOT_FOUND);
  await plainly(() =>
    db.withUser(actor.userId, async (client) => {
      const result = await client.query(
        "update opportunities set pipeline_stage_id = $3 where id = $1 and location_id = $2 and deleted_at is null",
        [id, actor.locationId, stageId],
      );
      if (!result.rowCount) throw new OpportunityError(NOT_FOUND);
    }),
  );
}

export async function setStatus(db: Db, actor: Actor, id: string, status: string): Promise<void> {
  if (!isId(id)) throw new OpportunityError(NOT_FOUND);
  if (!(STATUSES as readonly string[]).includes(status)) throw new OpportunityError("Choose a status.");
  await db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      "update opportunities set status = $3 where id = $1 and location_id = $2 and deleted_at is null",
      [id, actor.locationId, status],
    );
    if (!result.rowCount) throw new OpportunityError(NOT_FOUND);
  });
}

/** Removes it from the board. The row is kept so it can be restored. */
export async function deleteOpportunity(db: Db, actor: Actor, id: string): Promise<void> {
  if (!isId(id)) throw new OpportunityError(NOT_FOUND);
  await db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      "update opportunities set deleted_at = now() where id = $1 and location_id = $2 and deleted_at is null",
      [id, actor.locationId],
    );
    if (!result.rowCount) throw new OpportunityError(NOT_FOUND);
  });
}

/** A contact's opportunities, for the contact page. */
export async function listForContact(db: Db, actor: Actor, contactId: string): Promise<Opportunity[]> {
  if (!isId(contactId)) return [];
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `${OPPORTUNITY_SELECT}
        where o.contact_id = $1 and o.location_id = $2 and o.deleted_at is null and c.deleted_at is null
        order by o.created_at desc`,
      [contactId, actor.locationId],
    );
    return result.rows.map(toOpportunity);
  });
}
