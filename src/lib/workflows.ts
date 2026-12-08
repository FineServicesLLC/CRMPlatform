import type { PoolClient } from "pg";
import { AI_PROVIDERS, draftMessage, isAiProvider, type AiCaller } from "./ai";
import { isId, type Actor } from "./contacts";
import { sendFromSystem, type Senders } from "./conversations";
import type { Db } from "./db";
import { requestFromSystem } from "./reputation";
import { fillBlanks, type BlankValues } from "./blanks";
import { quoteLinkFor } from "./quote-link";

export { fillBlanks };

/**
 * Automation. A workflow is one trigger followed by an ordered list of steps;
 * a run is one contact going through it.
 *
 * Building and reading run as the signed-in person, so the database's row
 * level security applies (anyone in the business can look, an admin changes).
 * Enrolling happens in the database off the event log. Doing the steps
 * (`runDueWorkflows`) is system work with no person behind it: every query
 * there is pinned to the run's own business.
 */

export class WorkflowError extends Error {}

export const TRIGGERS = {
  contact_created: "A contact is created",
  tag_added: "A tag is added to a contact",
  opportunity_created: "An opportunity is created",
  stage_changed: "An opportunity moves to a stage",
  status_changed: "An opportunity is won, lost or reopened",
  appointment_booked: "An appointment is booked",
  appointment_status: "An appointment's status changes",
  task_completed: "A task is completed",
} as const;
export type TriggerType = keyof typeof TRIGGERS;

export const ACTIONS = {
  wait: "Wait",
  send_sms: "Send a text",
  send_email: "Send an email",
  ai_message: "Have AI write and send a message (Pro)",
  review_request: "Ask for a review",
  create_task: "Create a task",
  add_note: "Add a note",
  add_tag: "Add a tag",
  remove_tag: "Remove a tag",
  move_stage: "Move the opportunity to a stage",
  set_status: "Mark the opportunity won, lost or open",
} as const;
export type ActionType = keyof typeof ACTIONS;

/** Where a message the AI wrote goes. */
export const AI_DELIVERY = { sms: "Send it as a text", email: "Send it as an email", note: "Save it as a note for my team to review" } as const;

export const WAIT_UNITS = { minutes: 1, hours: 60, days: 1440 } as const;
const OPPORTUNITY_STATUSES = ["open", "won", "lost", "abandoned"];
const APPOINTMENT_STATUSES = ["confirmed", "new", "showed", "noshow", "cancelled", "invalid"];

export type Config = Record<string, string | number>;
export type Step = { id: string; position: number; action: ActionType; config: Config };
export type WorkflowSummary = {
  id: string;
  name: string;
  status: "draft" | "published";
  trigger: TriggerType;
  triggerConfig: Config;
  allowReentry: boolean;
  stepCount: number;
  active: number;
  finished: number;
  dateUpdated: Date;
};
export type Workflow = Omit<WorkflowSummary, "stepCount" | "active" | "finished"> & { steps: Step[] };
export type RunLogEntry = { at: string; step: number; action: string; result: string };
export type Run = {
  id: string;
  contactId: string;
  contactName: string;
  status: "waiting" | "done" | "failed" | "stopped";
  nextPosition: number;
  runAt: Date;
  log: RunLogEntry[];
  lastError: string | null;
  dateAdded: Date;
};

const text = (value: unknown, limit: number) => String(value ?? "").trim().slice(0, limit);

/** Checks one trigger's settings and returns them in stored form. */
async function cleanTrigger(client: PoolClient, locationId: string, type: string, raw: Config): Promise<Config> {
  if (!(type in TRIGGERS)) throw new WorkflowError("Choose what starts the workflow.");
  if (type === "tag_added") {
    const tag = text(raw.tag, 60).toLowerCase();
    return tag ? { tag } : {};
  }
  if (type === "stage_changed") {
    const stage = text(raw.stage_id, 40);
    if (!stage) return {};
    await requireStage(client, locationId, stage);
    return { stage_id: stage };
  }
  if (type === "status_changed" || type === "appointment_status") {
    const status = text(raw.status, 20);
    if (!status) return {};
    const allowed = type === "status_changed" ? OPPORTUNITY_STATUSES : APPOINTMENT_STATUSES;
    if (!allowed.includes(status)) throw new WorkflowError("Choose a status from the list.");
    return { status };
  }
  return {};
}

async function requireStage(client: PoolClient, locationId: string, stageId: string): Promise<void> {
  const found = isId(stageId)
    ? await client.query("select 1 from pipeline_stages where id = $1 and location_id = $2", [stageId, locationId])
    : null;
  if (!found?.rowCount) throw new WorkflowError("Choose a pipeline stage from the list.");
}

/** Checks one step's settings and returns them in stored form. */
async function cleanStep(client: PoolClient, locationId: string, action: string, raw: Config): Promise<Config> {
  switch (action) {
    case "wait": {
      const unit = text(raw.unit, 10);
      const amount = Number(raw.amount);
      if (!(unit in WAIT_UNITS)) throw new WorkflowError("Choose minutes, hours or days.");
      const minutes = amount * WAIT_UNITS[unit as keyof typeof WAIT_UNITS];
      if (!Number.isInteger(amount) || amount < 1 || minutes > 365 * 1440) {
        throw new WorkflowError("Wait for a whole number, up to a year.");
      }
      return { amount, unit };
    }
    case "add_tag":
    case "remove_tag": {
      // Tags are kept in lower case everywhere.
      const tag = text(raw.tag, 60).toLowerCase();
      if (!tag) throw new WorkflowError("Type the tag.");
      return { tag };
    }
    case "create_task": {
      const title = text(raw.title, 200);
      const dueDays = Number(raw.due_days ?? 0);
      if (!title) throw new WorkflowError("Give the task a title.");
      if (!Number.isInteger(dueDays) || dueDays < 0 || dueDays > 365) {
        throw new WorkflowError("Due in a whole number of days, up to a year.");
      }
      return { title, due_days: dueDays };
    }
    case "add_note": {
      const body = text(raw.body, 5000);
      if (!body) throw new WorkflowError("Type the note.");
      return { body };
    }
    case "move_stage": {
      const stage = text(raw.stage_id, 40);
      await requireStage(client, locationId, stage);
      return { stage_id: stage };
    }
    case "set_status": {
      const status = text(raw.status, 20);
      if (!OPPORTUNITY_STATUSES.includes(status)) throw new WorkflowError("Choose a status from the list.");
      return { status };
    }
    case "send_sms": {
      const body = text(raw.body, 1600);
      if (!body) throw new WorkflowError("Type the text message.");
      return { body };
    }
    case "send_email": {
      const subject = text(raw.subject, 300);
      const body = text(raw.body, 20000);
      if (!subject || !body) throw new WorkflowError("Give the email a subject and a message.");
      return { subject, body };
    }
    case "ai_message": {
      const provider = text(raw.provider, 20);
      const deliver = text(raw.deliver, 10);
      const instruction = text(raw.instruction, 2000);
      const subject = text(raw.subject, 300);
      if (!isAiProvider(provider)) throw new WorkflowError("Choose Claude or ChatGPT.");
      if (!(deliver in AI_DELIVERY)) throw new WorkflowError("Choose how the message is delivered.");
      if (!instruction) throw new WorkflowError("Say what the message should do.");
      if (deliver === "email" && !subject) throw new WorkflowError("Give the email a subject.");
      return deliver === "email" ? { provider, deliver, instruction, subject } : { provider, deliver, instruction };
    }
    case "review_request": {
      const channel = text(raw.channel, 10);
      if (channel !== "sms" && channel !== "email") throw new WorkflowError("Choose text or email for the review request.");
      return { channel };
    }
    default:
      throw new WorkflowError("Choose what the step does.");
  }
}

/** Says what a step does in a line, for lists and the run history. */
export function describeStep(action: ActionType, config: Config, stageNames: Record<string, string> = {}): string {
  switch (action) {
    case "wait":
      return `Wait ${config.amount} ${Number(config.amount) === 1 ? String(config.unit).replace(/s$/, "") : config.unit}`;
    case "add_tag":
      return `Add the tag "${config.tag}"`;
    case "remove_tag":
      return `Remove the tag "${config.tag}"`;
    case "create_task":
      return `Create the task "${config.title}", due ${Number(config.due_days) ? `in ${config.due_days} ${Number(config.due_days) === 1 ? "day" : "days"}` : "the same day"}`;
    case "add_note":
      return `Add the note "${String(config.body).slice(0, 80)}"`;
    case "move_stage":
      return `Move the opportunity to "${stageNames[String(config.stage_id)] ?? "a stage"}"`;
    case "set_status":
      return `Mark the opportunity ${config.status}`;
    case "send_sms":
      return `Text: "${String(config.body).slice(0, 80)}"`;
    case "send_email":
      return `Email: "${config.subject}"`;
    case "ai_message": {
      const who = isAiProvider(String(config.provider)) ? AI_PROVIDERS[String(config.provider) as keyof typeof AI_PROVIDERS].label : "AI";
      const how = config.deliver === "sms" ? "a text" : config.deliver === "email" ? "an email" : "a note for the team";
      return `${who} writes ${how}: "${String(config.instruction).slice(0, 80)}"`;
    }
    case "review_request":
      return `Ask for a review by ${config.channel === "email" ? "email" : "text"}`;
  }
}

export function describeTrigger(type: TriggerType, config: Config, stageNames: Record<string, string> = {}): string {
  if (type === "tag_added" && config.tag) return `The tag "${config.tag}" is added to a contact`;
  if (type === "stage_changed" && config.stage_id) {
    return `An opportunity moves to "${stageNames[String(config.stage_id)] ?? "a stage"}"`;
  }
  if (type === "status_changed" && config.status) return `An opportunity is marked ${config.status}`;
  if (type === "appointment_status" && config.status) return `An appointment is marked ${config.status}`;
  return TRIGGERS[type];
}

// ------------------------------------------------------------- building

export async function listWorkflows(db: Db, actor: Actor): Promise<WorkflowSummary[]> {
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select w.id, w.name, w.status, w.trigger_type, w.trigger_config, w.allow_reentry, w.date_updated,
              (select count(*)::int from workflow_steps s where s.workflow_id = w.id) as step_count,
              (select count(*)::int from workflow_runs r where r.workflow_id = w.id and r.status = 'waiting') as active,
              (select count(*)::int from workflow_runs r where r.workflow_id = w.id and r.status = 'done') as finished
         from workflows w where w.location_id = $1 order by w.date_added, w.id`,
      [actor.locationId],
    );
    return result.rows.map((row) => ({
      id: row.id,
      name: row.name,
      status: row.status,
      trigger: row.trigger_type,
      triggerConfig: row.trigger_config,
      allowReentry: row.allow_reentry,
      stepCount: row.step_count,
      active: row.active,
      finished: row.finished,
      dateUpdated: row.date_updated,
    }));
  });
}

export async function getWorkflow(db: Db, actor: Actor, id: string): Promise<Workflow | null> {
  if (!isId(id)) return null;
  return db.withUser(actor.userId, async (client) => {
    const found = await client.query(
      `select id, name, status, trigger_type, trigger_config, allow_reentry, date_updated
         from workflows where id = $1 and location_id = $2`,
      [id, actor.locationId],
    );
    const row = found.rows[0];
    if (!row) return null;
    const steps = await client.query(
      "select id, position, action_type, config from workflow_steps where workflow_id = $1 order by position",
      [id],
    );
    return {
      id: row.id,
      name: row.name,
      status: row.status,
      trigger: row.trigger_type,
      triggerConfig: row.trigger_config,
      allowReentry: row.allow_reentry,
      dateUpdated: row.date_updated,
      steps: steps.rows.map((step) => ({
        id: step.id,
        position: step.position,
        action: step.action_type,
        config: step.config,
      })),
    };
  });
}

/** Stage names by id, for the pickers and for describing steps. */
export async function stageChoices(db: Db, actor: Actor): Promise<{ id: string; label: string }[]> {
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select s.id, p.name || ': ' || s.name as label
         from pipeline_stages s join pipelines p on p.id = s.pipeline_id
        where s.location_id = $1 order by p.date_added, s.position`,
      [actor.locationId],
    );
    return result.rows as { id: string; label: string }[];
  });
}

const NO_CHANGE = "Only an admin can change automations.";

/** Makes a draft workflow and returns its id. */
export async function createWorkflow(
  db: Db,
  actor: Actor,
  input: { name: string; trigger: string; triggerConfig?: Config },
): Promise<string> {
  const name = input.name.trim().slice(0, 120);
  if (!name) throw new WorkflowError("Give the workflow a name.");
  return db.withUser(actor.userId, async (client) => {
    const config = await cleanTrigger(client, actor.locationId, input.trigger, input.triggerConfig ?? {});
    await requireAdmin(client, actor.locationId);
    const result = await client.query(
      `insert into workflows (location_id, name, trigger_type, trigger_config) values ($1, $2, $3, $4) returning id`,
      [actor.locationId, name, input.trigger, config],
    );
    return result.rows[0].id as string;
  });
}

async function requireAdmin(client: PoolClient, locationId: string): Promise<void> {
  const result = await client.query("select public.is_location_admin($1) as ok", [locationId]);
  if (!result.rows[0].ok) throw new WorkflowError(NO_CHANGE);
}

export async function updateWorkflow(
  db: Db,
  actor: Actor,
  id: string,
  input: { name: string; trigger: string; triggerConfig?: Config; allowReentry?: boolean },
): Promise<void> {
  const name = input.name.trim().slice(0, 120);
  if (!name) throw new WorkflowError("Give the workflow a name.");
  if (!isId(id)) throw new WorkflowError("That workflow was not found.");
  await db.withUser(actor.userId, async (client) => {
    const config = await cleanTrigger(client, actor.locationId, input.trigger, input.triggerConfig ?? {});
    await requireAdmin(client, actor.locationId);
    const result = await client.query(
      `update workflows set name = $3, trigger_type = $4, trigger_config = $5, allow_reentry = $6
        where id = $1 and location_id = $2`,
      [id, actor.locationId, name, input.trigger, config, Boolean(input.allowReentry)],
    );
    if (!result.rowCount) throw new WorkflowError("That workflow was not found.");
  });
}

/** Turns a workflow on or off. Turning it off also stops contacts part-way through. */
export async function setPublished(db: Db, actor: Actor, id: string, published: boolean): Promise<void> {
  if (!isId(id)) throw new WorkflowError("That workflow was not found.");
  await db.withUser(actor.userId, async (client) => {
    await requireAdmin(client, actor.locationId);
    if (published) {
      const steps = await client.query("select 1 from workflow_steps where workflow_id = $1 and location_id = $2 limit 1", [
        id,
        actor.locationId,
      ]);
      if (!steps.rowCount) throw new WorkflowError("Add at least one step before turning it on.");
    }
    const result = await client.query("update workflows set status = $3 where id = $1 and location_id = $2", [
      id,
      actor.locationId,
      published ? "published" : "draft",
    ]);
    if (!result.rowCount) throw new WorkflowError("That workflow was not found.");
    if (!published) {
      await client.query(
        "update workflow_runs set status = 'stopped' where workflow_id = $1 and location_id = $2 and status = 'waiting'",
        [id, actor.locationId],
      );
    }
  });
}

export async function deleteWorkflow(db: Db, actor: Actor, id: string): Promise<void> {
  if (!isId(id)) return;
  await db.withUser(actor.userId, (client) =>
    client.query("delete from workflows where id = $1 and location_id = $2", [id, actor.locationId]),
  );
}

export const RECIPES = {
  new_lead: {
    name: "New lead: call right away, chase the next day",
    detail: "Makes a call task the moment a contact comes in, and a second one a day later.",
    trigger: "contact_created",
    steps: [
      ["create_task", { title: "Call {{contact.first_name}}: new lead", due_days: 0 }],
      ["wait", { amount: 1, unit: "days" }],
      ["create_task", { title: "Call {{contact.first_name}} again: lead hasn't booked", due_days: 0 }],
    ],
  },
  no_show: {
    name: "No-show: call to rebook",
    detail: "When an appointment is marked No-show, tags the contact and makes a task to rebook.",
    trigger: "appointment_status",
    triggerConfig: { status: "noshow" },
    steps: [
      ["add_tag", { tag: "no-show" }],
      ["create_task", { title: "Call {{contact.first_name}} to rebook", due_days: 0 }],
    ],
  },
  review: {
    name: "Job won: ask for a review",
    detail: "Three days after an opportunity is marked won, texts the customer your review link.",
    trigger: "status_changed",
    triggerConfig: { status: "won" },
    steps: [
      ["wait", { amount: 3, unit: "days" }],
      ["review_request", { channel: "sms" }],
    ],
  },
} as const satisfies Record<
  string,
  { name: string; detail: string; trigger: TriggerType; triggerConfig?: Config; steps: readonly (readonly [ActionType, Config])[] }
>;

/** Makes a ready-made workflow as a draft, to look over and turn on. */
export async function createFromRecipe(db: Db, actor: Actor, key: string): Promise<string> {
  if (!Object.hasOwn(RECIPES, key)) throw new WorkflowError("That starter was not found.");
  const recipe = RECIPES[key as keyof typeof RECIPES];
  const id = await createWorkflow(db, actor, {
    name: recipe.name,
    trigger: recipe.trigger,
    triggerConfig: "triggerConfig" in recipe ? recipe.triggerConfig : {},
  });
  for (const [action, config] of recipe.steps) await addStep(db, actor, id, action, config);
  return id;
}

/** Adds a step to the end. */
export async function addStep(db: Db, actor: Actor, workflowId: string, action: string, raw: Config): Promise<void> {
  if (!isId(workflowId)) throw new WorkflowError("That workflow was not found.");
  await db.withUser(actor.userId, async (client) => {
    const config = await cleanStep(client, actor.locationId, action, raw);
    await requireAdmin(client, actor.locationId);
    const result = await client.query(
      `insert into workflow_steps (location_id, workflow_id, position, action_type, config)
       select w.location_id, w.id,
              coalesce((select max(position) + 1 from workflow_steps s where s.workflow_id = w.id), 0), $3, $4
         from workflows w where w.id = $1 and w.location_id = $2
       returning 1`,
      [workflowId, actor.locationId, action, config],
    );
    if (!result.rowCount) throw new WorkflowError("That workflow was not found.");
  });
}

/** Renumbers a workflow's steps 0, 1, 2… in their current order. */
async function renumber(client: PoolClient, workflowId: string): Promise<void> {
  await client.query(
    `update workflow_steps s set position = o.place
       from (select id, row_number() over (order by position) - 1 as place
               from workflow_steps where workflow_id = $1) o
      where s.id = o.id and s.position <> o.place`,
    [workflowId],
  );
}

export async function removeStep(db: Db, actor: Actor, stepId: string): Promise<void> {
  if (!isId(stepId)) return;
  await db.withUser(actor.userId, async (client) => {
    const removed = await client.query(
      "delete from workflow_steps where id = $1 and location_id = $2 returning workflow_id",
      [stepId, actor.locationId],
    );
    if (removed.rowCount) await renumber(client, removed.rows[0].workflow_id);
  });
}

/** Moves a step one place earlier or later. */
export async function moveStep(db: Db, actor: Actor, stepId: string, direction: "up" | "down"): Promise<void> {
  if (!isId(stepId)) return;
  await db.withUser(actor.userId, async (client) => {
    const found = await client.query(
      "select workflow_id, position from workflow_steps where id = $1 and location_id = $2",
      [stepId, actor.locationId],
    );
    const step = found.rows[0];
    if (!step) return;
    const other = step.position + (direction === "up" ? -1 : 1);
    // The order is only checked when the change is complete, so a swap is safe.
    await client.query(
      `update workflow_steps set position = case when id = $1 then $3::int else $2::int end
        where workflow_id = $4 and (id = $1 or position = $3)
          and exists (select 1 from workflow_steps where workflow_id = $4 and position = $3)`,
      [stepId, step.position, other, step.workflow_id],
    );
  });
}

export async function listRuns(db: Db, actor: Actor, workflowId: string, limit = 50): Promise<Run[]> {
  if (!isId(workflowId)) return [];
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select r.id, r.contact_id, coalesce(c.name, c.company_name, c.email::text, c.phone, 'No name') as contact_name,
              r.status, r.next_position, r.run_at, r.log, r.last_error, r.date_added
         from workflow_runs r join contacts c on c.id = r.contact_id
        where r.workflow_id = $1 and r.location_id = $2
        order by r.date_added desc, r.id limit $3`,
      [workflowId, actor.locationId, limit],
    );
    return result.rows.map((row) => ({
      id: row.id,
      contactId: row.contact_id,
      contactName: row.contact_name,
      status: row.status,
      nextPosition: row.next_position,
      runAt: row.run_at,
      log: row.log,
      lastError: row.last_error,
      dateAdded: row.date_added,
    }));
  });
}

/** Takes one contact out of a workflow part-way through. */
export async function stopRun(db: Db, actor: Actor, runId: string): Promise<void> {
  if (!isId(runId)) return;
  await db.withUser(actor.userId, (client) =>
    client.query("update workflow_runs set status = 'stopped' where id = $1 and location_id = $2 and status = 'waiting'", [
      runId,
      actor.locationId,
    ]),
  );
}

// -------------------------------------------------------------- running

type ContactRow = {
  id: string;
  first_name: string | null;
  last_name: string | null;
  name: string | null;
  email: string | null;
  phone: string | null;
  assigned_to: string | null;
};

type RunRow = {
  id: string;
  location_id: string;
  workflow_id: string;
  contact_id: string;
  opportunity_id: string | null;
  next_position: number;
};

/** The opportunity a step should act on: the one that started the run, else the contact's newest open one. */
async function targetOpportunity(client: PoolClient, run: RunRow): Promise<string | null> {
  const result = await client.query(
    `select id from opportunities
      where location_id = $1 and contact_id = $2 and deleted_at is null and (id = $3 or status = 'open')
      order by (id = $3) desc nulls last, created_at desc limit 1`,
    [run.location_id, run.contact_id, run.opportunity_id],
  );
  return result.rows[0]?.id ?? null;
}

/** Does one step and says what happened. */
async function doStep(
  client: PoolClient,
  run: RunRow,
  contact: ContactRow,
  action: ActionType,
  config: Config,
  now: Date,
  senders?: Senders,
  aiCaller?: AiCaller,
): Promise<string> {
  const location = run.location_id;
  switch (action) {
    case "add_tag": {
      const tag = String(config.tag);
      await client.query(
        "insert into tags (location_id, name) values ($1, $2) on conflict (location_id, name) do nothing",
        [location, tag],
      );
      await client.query(
        `insert into contact_tags (contact_id, tag_id, location_id)
         select $2, t.id, t.location_id from tags t where t.location_id = $1 and t.name = $3
         on conflict do nothing`,
        [location, contact.id, tag],
      );
      return `Added the tag "${tag}"`;
    }
    case "remove_tag": {
      await client.query(
        `delete from contact_tags ct using tags t
          where ct.tag_id = t.id and ct.contact_id = $2 and t.location_id = $1 and t.name = $3`,
        [location, contact.id, String(config.tag)],
      );
      return `Removed the tag "${config.tag}"`;
    }
    case "create_task": {
      const title = fillBlanks(String(config.title), contact) || String(config.title);
      await client.query(
        `insert into tasks (location_id, contact_id, title, due_date, assigned_to) values ($1, $2, $3, $4, $5)`,
        [location, contact.id, title, new Date(now.getTime() + Number(config.due_days) * 86400000), contact.assigned_to],
      );
      return `Created the task "${title}"`;
    }
    case "add_note": {
      await client.query("insert into notes (location_id, contact_id, body) values ($1, $2, $3)", [
        location,
        contact.id,
        fillBlanks(String(config.body), contact) || String(config.body),
      ]);
      return "Added a note";
    }
    case "move_stage": {
      const target = await targetOpportunity(client, run);
      if (!target) return "Skipped: this contact has no open opportunity to move";
      const moved = await client.query(
        `update opportunities o set pipeline_stage_id = s.id
           from pipeline_stages s
          where o.id = $2 and o.location_id = $1 and s.id = $3 and s.location_id = $1 and s.pipeline_id = o.pipeline_id
        returning s.name`,
        [location, target, String(config.stage_id)],
      );
      return moved.rowCount
        ? `Moved the opportunity to "${moved.rows[0].name}"`
        : "Skipped: that stage is not in this opportunity's pipeline";
    }
    case "set_status": {
      const target = await targetOpportunity(client, run);
      if (!target) return "Skipped: this contact has no opportunity to mark";
      await client.query("update opportunities set status = $3 where id = $2 and location_id = $1", [
        location,
        target,
        String(config.status),
      ]);
      return `Marked the opportunity ${config.status}`;
    }
    case "send_sms":
    case "send_email": {
      const body = String(config.body);
      let blanks: BlankValues = contact;
      if (/\{\{\s*quote_link\s*\}\}/i.test(body)) {
        const link = await quoteLinkFor(client, location, contact.id);
        if (!link) return "Skipped: the instant quote page is switched off";
        blanks = { ...contact, quote_link: link };
      }
      return sendFromSystem(
        client,
        { locationId: location, contactId: contact.id },
        action === "send_sms"
          ? { channel: "SMS", body: fillBlanks(body, blanks) }
          : { channel: "Email", subject: fillBlanks(String(config.subject), blanks), body: fillBlanks(body, blanks) },
        senders,
      );
    }
    case "ai_message": {
      const provider = String(config.provider);
      if (!isAiProvider(provider)) return "Skipped: choose Claude or ChatGPT for this step";
      const target = { locationId: location, contactId: contact.id };
      const kind = config.deliver === "sms" ? "text" : config.deliver === "email" ? "email" : "note";
      const draft = await draftMessage(client, target, { provider, instruction: String(config.instruction), kind }, aiCaller);
      if ("skipped" in draft) return `Skipped: ${draft.skipped}`;
      const who = AI_PROVIDERS[provider].label;
      if (kind === "note") {
        await client.query("insert into notes (location_id, contact_id, body) values ($1, $2, $3)", [
          location,
          contact.id,
          `Draft written by ${who}:\n\n${draft.text}`,
        ]);
        return `${who} wrote a note for the team`;
      }
      const sent = await sendFromSystem(
        client,
        target,
        kind === "text"
          ? { channel: "SMS", body: draft.text }
          : { channel: "Email", subject: fillBlanks(String(config.subject), contact), body: draft.text },
        senders,
      );
      return `${who} wrote it. ${sent}`;
    }
    case "review_request":
      return requestFromSystem(client, { locationId: location, contactId: contact.id }, config.channel === "email" ? "Email" : "SMS", {
        senders,
        source: "workflow",
      });
    case "wait":
      return "";
  }
}

const STEPS_PER_TICK = 50;

/**
 * Does the steps that are due, for up to `limit` runs. Safe to call as often
 * as you like and from several places at once: each run is locked while it is
 * worked on, and a run that fails is marked failed without touching the rest.
 */
export async function runDueWorkflows(
  db: Db,
  options: { now?: Date; limit?: number; senders?: Senders; aiCaller?: AiCaller } = {},
): Promise<number> {
  const now = options.now ?? new Date();
  let handled = 0;
  for (; handled < (options.limit ?? 25); handled += 1) {
    const found = await db.asSystem(async (client) => {
      const due = await client.query(
        `select r.id, r.location_id, r.workflow_id, r.contact_id, r.opportunity_id, r.next_position, w.status as workflow_status
           from workflow_runs r join workflows w on w.id = r.workflow_id
          where r.status = 'waiting' and r.run_at <= $1
          order by r.run_at, r.id limit 1 for update of r skip locked`,
        [now],
      );
      const run = due.rows[0] as (RunRow & { workflow_status: string }) | undefined;
      if (!run) return false;

      const finish = (status: string, log: RunLogEntry[], error: string | null, position: number, runAt: Date = now) =>
        client.query(
          `update workflow_runs set status = $2, log = log || $3::jsonb, last_error = $4, next_position = $5, run_at = $6
            where id = $1`,
          [run.id, status, JSON.stringify(log), error, position, runAt],
        );

      const contactResult = await client.query(
        `select id, first_name, last_name, name, email::text as email, phone, assigned_to
           from contacts where id = $1 and location_id = $2 and deleted_at is null`,
        [run.contact_id, run.location_id],
      );
      const contact = contactResult.rows[0] as ContactRow | undefined;
      if (run.workflow_status !== "published" || !contact) {
        await finish("stopped", [], null, run.next_position);
        return true;
      }

      const steps = await client.query(
        `select position, action_type, config from workflow_steps
          where workflow_id = $1 and location_id = $2 and position >= $3 order by position limit $4`,
        [run.workflow_id, run.location_id, run.next_position, STEPS_PER_TICK],
      );
      const log: RunLogEntry[] = [];
      let position = run.next_position;
      for (const step of steps.rows as { position: number; action_type: ActionType; config: Config }[]) {
        position = step.position + 1;
        if (step.action_type === "wait") {
          const minutes = Number(step.config.amount) * WAIT_UNITS[step.config.unit as keyof typeof WAIT_UNITS];
          const until = new Date(now.getTime() + minutes * 60000);
          log.push({ at: now.toISOString(), step: step.position, action: "wait", result: `Waiting until ${until.toISOString()}` });
          await finish("waiting", log, null, position, until);
          return true;
        }
        try {
          // A step that fails is undone on its own; the steps before it stand.
          await client.query("savepoint step");
          const result = await doStep(client, run, contact, step.action_type, step.config, now, options.senders, options.aiCaller);
          await client.query("release savepoint step");
          log.push({ at: now.toISOString(), step: step.position, action: step.action_type, result });
        } catch (error) {
          await client.query("rollback to savepoint step");
          const message = error instanceof Error ? error.message : String(error);
          log.push({ at: now.toISOString(), step: step.position, action: step.action_type, result: `Failed: ${message}` });
          await finish("failed", log, message, step.position);
          return true;
        }
      }
      // More steps than one pass handles: carry on next time. Otherwise done.
      const more = steps.rows.length === STEPS_PER_TICK;
      await finish(more ? "waiting" : "done", log, null, position);
      return true;
    });
    if (!found) break;
  }
  return handled;
}
