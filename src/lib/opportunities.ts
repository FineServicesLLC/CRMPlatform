import type { PoolClient } from "pg";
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

/** The pipeline a brand-new business starts with. Every part of it can be renamed, reordered or deleted. */
export const STARTER_PIPELINE = { name: "Sales", stages: ["New lead", "Contacted", "Quote sent", "Scheduled", "Done"] };

/** Gives a business with no pipelines the starter one. Runs inside the caller's transaction. */
export async function addStarterPipeline(client: PoolClient, locationId: string): Promise<void> {
  const pipeline = await client.query("insert into pipelines (location_id, name) values ($1, $2) returning id", [
    locationId,
    STARTER_PIPELINE.name,
  ]);
  await client.query(
    `insert into pipeline_stages (location_id, pipeline_id, name, position)
     select $1, $2, stage, position - 1 from unnest($3::text[]) with ordinality as t(stage, position)`,
    [locationId, pipeline.rows[0].id, STARTER_PIPELINE.stages],
  );
}

const NO_PIPELINE = "That pipeline was not found.";
const NO_STAGE = "That stage was not found.";

type Client = PoolClient;

async function requireAdmin(client: Client, actor: Actor) {
  const admin = await client.query("select public.is_location_admin($1) as ok", [actor.locationId]);
  if (!admin.rows[0].ok) throw new OpportunityError("Only an admin can change pipelines.");
}

const cleanName = (raw: string, what: string) => {
  const name = raw.trim();
  if (!name) throw new OpportunityError(`Give the ${what} a name.`);
  if (name.length > 100) throw new OpportunityError(`Keep the ${what} name under 100 characters.`);
  return name;
};

/**
 * Opportunities still on the board block a delete, so nothing disappears by
 * surprise. Ones already deleted (or whose contact was deleted) are hidden
 * everywhere, so they are cleared out of the way instead.
 */
async function clearForDelete(client: Client, actor: Actor, column: "pipeline_id" | "pipeline_stage_id", id: string, what: string) {
  const showing = await client.query(
    `select count(*)::int as n from opportunities o join contacts c on c.id = o.contact_id
      where o.${column} = $1 and o.location_id = $2 and o.deleted_at is null and c.deleted_at is null`,
    [id, actor.locationId],
  );
  const n = showing.rows[0].n as number;
  if (n > 0) {
    throw new OpportunityError(
      `This ${what} still has ${n} ${n === 1 ? "opportunity" : "opportunities"}. Move ${n === 1 ? "it" : "them"} to another ${what} first, then delete it.`,
    );
  }
  await client.query(`delete from opportunities where ${column} = $1 and location_id = $2`, [id, actor.locationId]);
}

/** Puts a pipeline's stages back to positions 0, 1, 2… in their current order. */
async function renumber(client: Client, pipelineId: string) {
  await client.query(
    `update pipeline_stages s set position = t.n - 1
       from (select id, row_number() over (order by position, date_added) as n from pipeline_stages where pipeline_id = $1) t
      where s.id = t.id and s.position <> t.n - 1`,
    [pipelineId],
  );
}

async function findStage(client: Client, actor: Actor, stageId: string) {
  if (!isId(stageId)) throw new OpportunityError(NO_STAGE);
  const stage = await client.query("select id, pipeline_id, position from pipeline_stages where id = $1 and location_id = $2", [
    stageId,
    actor.locationId,
  ]);
  if (!stage.rowCount) throw new OpportunityError(NO_STAGE);
  return stage.rows[0] as { id: string; pipeline_id: string; position: number };
}

async function stageNameTaken(client: Client, pipelineId: string, name: string, exceptId?: string) {
  const taken = await client.query(
    "select 1 from pipeline_stages where pipeline_id = $1 and lower(name) = lower($2) and id is distinct from $3::uuid",
    [pipelineId, name, exceptId ?? null],
  );
  if (taken.rowCount) throw new OpportunityError("This pipeline already has a stage with that name.");
}

export async function renamePipeline(db: Db, actor: Actor, pipelineId: string, rawName: string): Promise<void> {
  const name = cleanName(rawName, "pipeline");
  if (!isId(pipelineId)) throw new OpportunityError(NO_PIPELINE);
  await db.withUser(actor.userId, async (client) => {
    await requireAdmin(client, actor);
    const result = await client.query("update pipelines set name = $1 where id = $2 and location_id = $3", [
      name,
      pipelineId,
      actor.locationId,
    ]);
    if (!result.rowCount) throw new OpportunityError(NO_PIPELINE);
  });
}

/** Refused while opportunities are still on it. */
export async function deletePipeline(db: Db, actor: Actor, pipelineId: string): Promise<void> {
  if (!isId(pipelineId)) throw new OpportunityError(NO_PIPELINE);
  await db.withUser(actor.userId, async (client) => {
    await requireAdmin(client, actor);
    const found = await client.query("select 1 from pipelines where id = $1 and location_id = $2", [pipelineId, actor.locationId]);
    if (!found.rowCount) throw new OpportunityError(NO_PIPELINE);
    await clearForDelete(client, actor, "pipeline_id", pipelineId, "pipeline");
    await client.query("delete from pipelines where id = $1 and location_id = $2", [pipelineId, actor.locationId]);
  });
}

/** Adds a stage at the end of the pipeline. */
export async function addStage(db: Db, actor: Actor, pipelineId: string, rawName: string): Promise<string> {
  const name = cleanName(rawName, "stage");
  if (!isId(pipelineId)) throw new OpportunityError(NO_PIPELINE);
  return db.withUser(actor.userId, async (client) => {
    await requireAdmin(client, actor);
    const found = await client.query("select 1 from pipelines where id = $1 and location_id = $2", [pipelineId, actor.locationId]);
    if (!found.rowCount) throw new OpportunityError(NO_PIPELINE);
    await stageNameTaken(client, pipelineId, name);
    const created = await client.query(
      `insert into pipeline_stages (location_id, pipeline_id, name, position)
       select $1, $2, $3, coalesce(max(position), -1) + 1 from pipeline_stages where pipeline_id = $2
       returning id`,
      [actor.locationId, pipelineId, name],
    );
    return created.rows[0].id as string;
  });
}

export async function renameStage(db: Db, actor: Actor, stageId: string, rawName: string): Promise<void> {
  const name = cleanName(rawName, "stage");
  await db.withUser(actor.userId, async (client) => {
    await requireAdmin(client, actor);
    const stage = await findStage(client, actor, stageId);
    await stageNameTaken(client, stage.pipeline_id, name, stage.id);
    await client.query("update pipeline_stages set name = $1 where id = $2", [name, stage.id]);
  });
}

/** Swaps a stage with the one before it (-1) or after it (+1). */
export async function moveStage(db: Db, actor: Actor, stageId: string, direction: -1 | 1): Promise<void> {
  await db.withUser(actor.userId, async (client) => {
    await requireAdmin(client, actor);
    const stage = await findStage(client, actor, stageId);
    await renumber(client, stage.pipeline_id);
    const ordered = await client.query("select id from pipeline_stages where pipeline_id = $1 order by position", [stage.pipeline_id]);
    const ids = ordered.rows.map((row: { id: string }) => row.id);
    const from = ids.indexOf(stage.id);
    const to = from + direction;
    if (to < 0 || to >= ids.length) return;
    // The (pipeline, position) rule is checked at commit, so the swap can pass through a duplicate.
    await client.query("update pipeline_stages set position = $1 where id = $2", [to, ids[from]]);
    await client.query("update pipeline_stages set position = $1 where id = $2", [from, ids[to]]);
  });
}

/** Refused while opportunities are still in it, and for a pipeline's last stage. */
export async function deleteStage(db: Db, actor: Actor, stageId: string): Promise<void> {
  await db.withUser(actor.userId, async (client) => {
    await requireAdmin(client, actor);
    const stage = await findStage(client, actor, stageId);
    const count = await client.query("select count(*)::int as n from pipeline_stages where pipeline_id = $1", [stage.pipeline_id]);
    if (count.rows[0].n <= 1) throw new OpportunityError("A pipeline needs at least one stage. Delete the pipeline instead.");
    await clearForDelete(client, actor, "pipeline_stage_id", stage.id, "stage");
    await client.query("delete from pipeline_stages where id = $1", [stage.id]);
    await renumber(client, stage.pipeline_id);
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
