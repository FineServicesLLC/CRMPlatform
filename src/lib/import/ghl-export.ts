import type { PoolClient } from "pg";
import { normalizePhone, type Actor } from "../contacts";
import type { FieldObject, FieldType } from "../custom-fields";
import type { Db } from "../db";
import { parseCsv } from "./csv";
import { parseExportDate } from "./dates";

/**
 * Import of the screen export taken from the previous system on Dec 2, 2026.
 *
 * It works in two steps so nothing is written blind:
 *   1. `readExport` turns the files into a plan and lists every problem.
 *   2. `applyImport` writes the plan in one transaction (all or nothing) and
 *      `reconcile` then counts what is in the database against the files.
 *
 * Running it twice changes nothing the second time: every record is matched
 * on the id it had in the old system.
 */

export const EXPORT_FILES = {
  contacts: "GHL_contacts_table_all_fields.csv",
  attribution: "GHL_lead_source_attribution.csv",
  details: "GHL_contact_details_all_91.txt",
  opportunities: "GHL_opportunities_Epoxy-Leads-Meta-Ads.csv",
  stages: "pipeline_stages.csv",
  tasks: "GHL_tasks_all_178.csv",
  customFields: "GHL_custom_fields.csv",
  customValues: "GHL_custom_values.csv",
  tags: "GHL_tags.csv",
} as const;
export type ExportFileKey = keyof typeof EXPORT_FILES;
export type ExportFiles = Partial<Record<ExportFileKey, string>>;

export class ImportError extends Error {}

const DND_CHANNELS = ["Call", "Email", "SMS", "WhatsApp", "GMB", "FB"] as const;
type DndChannel = (typeof DND_CHANNELS)[number];

const FIELD_TYPES: Record<string, FieldType> = {
  "Single line": "TEXT",
  "Multi line": "LARGE_TEXT",
  "Text box list": "TEXTBOX_LIST",
  Number: "NUMERICAL",
  Phone: "PHONE",
  Monetary: "MONETORY",
  Email: "EMAIL",
  Checkbox: "CHECKBOX",
  "Dropdown (single)": "SINGLE_OPTIONS",
  "Dropdown (multiple)": "MULTIPLE_OPTIONS",
  "Radio select": "RADIO",
  "Date & time": "DATE",
  "Date picker": "DATE",
  "File upload": "FILE_UPLOAD",
};

/** Fields the old system lists as "custom" that are ordinary columns here. */
const BUILT_IN_KEYS = new Set([
  "contact.first_name",
  "contact.last_name",
  "contact.email",
  "contact.phone",
  "contact.type",
  "contact.source",
  "contact.date_of_birth",
  "contact.website",
  "contact.postal_code",
  "contact.city",
  "contact.state",
  "contact.country",
  "contact.timezone",
  "contact.company_name",
  "contact.address1",
  "opportunity.name",
  "opportunity.status",
  "opportunity.source",
  "opportunity.pipeline_id",
  "opportunity.pipeline_stage_id",
  "opportunity.monetary_value",
  "opportunity.assigned_to",
  "opportunity.lost_reason",
]);

export type PlannedField = {
  object: FieldObject;
  name: string;
  key: string;
  type: FieldType;
  folder: string | null;
  options: string[];
};

export type PlannedContact = {
  ghlId: string;
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  source: string | null;
  type: string;
  address1: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
  timezone: string | null;
  dateAdded: Date | null;
  tags: string[];
  dnd: boolean;
  dndChannels: DndChannel[];
  /** Custom field key -> value. */
  fields: Record<string, string>;
  note: string | null;
  attribution: { source: string | null; campaign: string | null; medium: string | null } | null;
};

export type PlannedOpportunity = {
  ghlId: string;
  contactGhlId: string;
  name: string;
  stage: string;
  status: "open" | "won" | "lost" | "abandoned";
  value: number;
  source: string | null;
  createdAt: Date | null;
  lastStatusChangeAt: Date | null;
  lastStageChangeAt: Date | null;
};

export type PlannedTask = {
  ghlId: string;
  title: string;
  body: string | null;
  contactGhlId: string | null;
  dueDate: Date | null;
};

export type ImportPlan = {
  timeZone: string;
  fields: PlannedField[];
  builtInFields: string[];
  tags: string[];
  customValues: { name: string; key: string; value: string | null }[];
  pipeline: { name: string; stages: string[] } | null;
  /** Count and total per stage, as the old system's own board showed them. */
  stageTotals: { stage: string; count: number; total: number }[];
  contacts: PlannedContact[];
  opportunities: PlannedOpportunity[];
  tasks: PlannedTask[];
  warnings: string[];
  missingFiles: string[];
};

const blank = (value: string | undefined) => {
  const trimmed = (value ?? "").trim();
  return trimmed === "" || trimmed === "—" ? null : trimmed;
};
/** The export cuts long table cells short and marks them with three dots. */
const cutShort = (value: string | null) => !!value && /(\.\.\.|…)(\s*\|\s*\+\d+)?$/.test(value);
const money = (value: string | undefined) => {
  const number = Number((value ?? "").replace(/[$,\s]/g, ""));
  return Number.isFinite(number) ? number : 0;
};
const cleanKey = (raw: string) => raw.replace(/[{}\s]/g, "");

function readDetails(text: string): Map<string, { all: boolean; channels: Set<DndChannel> }> {
  const result = new Map<string, { all: boolean; channels: Set<DndChannel> }>();
  const parts = text.split(/#{20,}\r?\n# Contact ID: (\w+)\r?\n#{20,}\r?\n/);
  for (let i = 1; i < parts.length; i += 2) {
    const entry = { all: false, channels: new Set<DndChannel>() };
    for (const match of parts[i + 1].matchAll(/DnD enabled by \w+ for ([A-Za-z ]+)/g)) {
      const what = match[1].trim().toLowerCase();
      if (what.startsWith("all")) entry.all = true;
      const channel = DND_CHANNELS.find((name) => name.toLowerCase() === what);
      if (channel) entry.channels.add(channel);
    }
    result.set(parts[i], entry);
  }
  return result;
}

/** Step 1: read the files into a plan. Never touches the database. */
export function readExport(files: ExportFiles, timeZone = "America/Chicago"): ImportPlan {
  const warnings: string[] = [];
  const missingFiles = (Object.keys(EXPORT_FILES) as ExportFileKey[])
    .filter((key) => !files[key]?.trim())
    .map((key) => EXPORT_FILES[key]);
  const rows = (key: ExportFileKey) => (files[key] ? parseCsv(files[key]!) : []);
  const date = (text: string | undefined, what: string) => {
    const value = blank(text);
    if (!value) return null;
    const parsed = parseExportDate(value, timeZone);
    if (!parsed) warnings.push(`Could not read the date "${value}" (${what}).`);
    return parsed;
  };

  // ---- custom fields
  const fields: PlannedField[] = [];
  const builtInFields: string[] = [];
  for (const row of rows("customFields")) {
    const key = cleanKey(row["Key"] ?? "");
    const name = blank(row["Field name"]);
    if (!key || !name) continue;
    if (BUILT_IN_KEYS.has(key)) {
      builtInFields.push(name);
      continue;
    }
    const object = key.split(".")[0];
    const type = FIELD_TYPES[row["Field type"] ?? ""];
    if (object !== "contact" && object !== "opportunity" && object !== "business") {
      warnings.push(`Custom field "${name}" belongs to "${object}", which is not known. Skipped.`);
      continue;
    }
    if (!type) {
      warnings.push(`Custom field "${name}" has the unknown type "${row["Field type"]}". Skipped.`);
      continue;
    }
    fields.push({ object, name, key, type, folder: blank(row["Folder name"]), options: [] });
  }
  const contactFieldByName = new Map(fields.filter((field) => field.object === "contact").map((field) => [field.name, field]));

  // ---- contacts
  const details = files.details ? readDetails(files.details) : new Map();
  const attribution = new Map(rows("attribution").map((row) => [row["Contact ID"], row]));
  const contacts: PlannedContact[] = [];
  const seen = new Set<string>();

  for (const row of rows("contacts")) {
    const ghlId = blank(row["Contact ID"]);
    if (!ghlId) {
      warnings.push("A contact row has no id. Skipped.");
      continue;
    }
    if (seen.has(ghlId)) {
      warnings.push(`Contact ${ghlId} appears twice in the file. The second copy was skipped.`);
      continue;
    }
    seen.add(ghlId);
    // "Contact name" is shown as "initials | name".
    const shownName = blank((row["Contact name"] ?? "").replace(/^[^|]{1,3}\|\s*/, ""));
    const label = shownName ?? ghlId;

    let firstName = blank(row["First name"]);
    const lastName = blank(row["Last name"]);
    if (!firstName && !lastName) firstName = shownName;

    const typedPhone = blank(row["Phone"]);
    const phone = typedPhone ? normalizePhone(typedPhone) : null;
    if (typedPhone && !phone) warnings.push(`${label}: the phone number "${typedPhone}" could not be read and was left empty.`);

    let email = blank(row["Email"])?.toLowerCase() ?? null;
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      warnings.push(`${label}: the email "${email}" does not look right and was left empty.`);
      email = null;
    }

    const extra = attribution.get(ghlId);
    const tags = (extra?.["Tags (full)"] ?? "")
      .split(";")
      .map((tag) => tag.trim().toLowerCase())
      .filter(Boolean);
    if (!extra && blank(row["Tags"])) warnings.push(`${label}: the full tag list is missing, so no tags were imported.`);

    const dndCell = blank(row["DND"]);
    const seenDnd = details.get(ghlId) as { all: boolean; channels: Set<DndChannel> } | undefined;
    const dndChannels = seenDnd?.all ? [...DND_CHANNELS] : [...(seenDnd?.channels ?? [])];
    if (dndCell) {
      // The list shows the first channel (cut short) and "+N" for the rest.
      const firstChannel =
        DND_CHANNELS.find((name) => dndCell.toLowerCase().startsWith(name.toLowerCase())) ?? (/^s/i.test(dndCell) ? "SMS" : undefined);
      if (firstChannel && !dndChannels.includes(firstChannel)) dndChannels.push(firstChannel);
      const expected = 1 + Number(/\+(\d+)\s*$/.exec(dndCell)?.[1] ?? 0);
      if (dndChannels.length !== expected) {
        warnings.push(
          `${label}: do not disturb is on for ${expected} channel${expected === 1 ? "" : "s"} in the old system, but the export only names ${dndChannels.join(", ") || "none"}. Check this contact.`,
        );
      }
    }
    if (!dndCell && dndChannels.length) {
      warnings.push(`${label}: the history mentions do not disturb but the list shows it off. Left off.`);
      dndChannels.length = 0;
    }

    const values: Record<string, string> = {};
    for (const [name, field] of contactFieldByName) {
      const value = blank(row[name]);
      if (!value) continue;
      if (cutShort(value)) {
        warnings.push(`${label}: "${name}" was cut short in the export and was not imported.`);
        continue;
      }
      if (field.type === "FILE_UPLOAD") continue;
      values[field.key] = value;
      if (["RADIO", "SINGLE_OPTIONS", "CHECKBOX", "MULTIPLE_OPTIONS"].includes(field.type) && !field.options.includes(value)) {
        field.options.push(value);
      }
    }

    let note = blank(row["Last note"]);
    if (cutShort(note)) {
      warnings.push(`${label}: the last note was cut short in the export. Imported as far as it goes.`);
    }
    if (note === "No notes") note = null;

    contacts.push({
      ghlId,
      firstName,
      lastName,
      email,
      phone,
      source: blank(row["Contact source"]),
      type: (blank(row["Contact type"]) ?? "lead").toLowerCase(),
      address1: blank(row["Street address"]),
      city: blank(row["City"]),
      state: blank(row["State"]),
      postalCode: blank(row["Postal code"]),
      country: blank(row["Country"]),
      timezone: blank(row["Timezone"]),
      dateAdded: date(row["Created (CST)"], `${label}, created`),
      tags,
      dnd: seenDnd?.all ?? false,
      dndChannels,
      fields: values,
      note,
      attribution:
        extra && (blank(extra["First attribution source"]) || blank(extra["First attribution campaign"]))
          ? {
              source: blank(extra["First attribution source"]),
              campaign: blank(extra["First attribution campaign"]),
              medium: blank(extra["First attribution channel"]),
            }
          : null,
    });
  }

  // Option lists are not in the export, so they are rebuilt from the answers
  // contacts actually gave. A field nobody answered gets no options yet.
  for (const field of fields) {
    if (["RADIO", "SINGLE_OPTIONS", "CHECKBOX", "MULTIPLE_OPTIONS"].includes(field.type) && field.options.length === 0) {
      warnings.push(`"${field.name}" is a choice field but its choices are not in the export. Add them under Settings, Custom fields.`);
    }
  }

  // ---- tags
  const tags = [...new Set([...rows("tags").map((row) => (row["Tag name"] ?? "").trim().toLowerCase()), ...contacts.flatMap((c) => c.tags)])]
    .filter(Boolean)
    .sort();

  // ---- custom values
  const customValues = rows("customValues")
    .map((row) => ({ name: blank(row["Name"]), key: cleanKey(row["Key"] ?? ""), value: blank(row["Value"]) }))
    .filter((row): row is { name: string; key: string; value: string | null } => !!row.name && !!row.key);

  // ---- pipeline
  const stageRows = rows("stages").sort((a, b) => Number(a["Stage order"]) - Number(b["Stage order"]));
  const pipeline = stageRows.length ? { name: stageRows[0]["Pipeline"].trim(), stages: stageRows.map((row) => row["Stage"].trim()) } : null;
  const stageTotals = stageRows.map((row) => ({
    stage: row["Stage"].trim(),
    count: Number(row["Opportunities (all statuses)"]) || 0,
    total: money(row["Total value"]),
  }));

  // ---- opportunities
  const opportunities: PlannedOpportunity[] = [];
  const perContact = new Map<string, number>();
  for (const row of rows("opportunities")) {
    const contactGhlId = blank(row["Contact ID"]);
    const name = blank(row["Opportunity name"]);
    if (!contactGhlId || !name) {
      warnings.push("An opportunity row has no contact or no name. Skipped.");
      continue;
    }
    if (!seen.has(contactGhlId)) {
      warnings.push(`Opportunity "${name}" belongs to a contact that is not in the contacts file. Skipped.`);
      continue;
    }
    const stage = (row["Stage"] ?? "").trim();
    if (!pipeline?.stages.includes(stage)) {
      warnings.push(`Opportunity "${name}" is in the stage "${stage}", which is not in the pipeline file. Skipped.`);
      continue;
    }
    const status = (row["Status"] ?? "").trim().toLowerCase();
    if (status !== "open" && status !== "won" && status !== "lost" && status !== "abandoned") {
      warnings.push(`Opportunity "${name}" has the unknown status "${row["Status"]}". Skipped.`);
      continue;
    }
    // The export has no opportunity id, so one is made from the contact's.
    const index = (perContact.get(contactGhlId) ?? 0) + 1;
    perContact.set(contactGhlId, index);
    opportunities.push({
      ghlId: `export:${contactGhlId}:${index}`,
      contactGhlId,
      name,
      stage,
      status,
      value: money(row["Value"]),
      source: blank(row["Source"]),
      createdAt: date(row["Created on (CST)"], `${name}, created`),
      lastStatusChangeAt: date(row["Last status change date (CST)"], `${name}, status change`),
      lastStageChangeAt: date(row["Last stage change date (CST)"], `${name}, stage change`),
    });
  }

  // ---- tasks (linked to contacts by name: the export has no id for them)
  const byName = new Map<string, string[]>();
  for (const contact of contacts) {
    const name = [contact.firstName, contact.lastName].filter(Boolean).join(" ").toLowerCase();
    if (name) byName.set(name, [...(byName.get(name) ?? []), contact.ghlId]);
  }
  const tasks: PlannedTask[] = [];
  let unlinked = 0;
  rows("tasks").forEach((row, index) => {
    const title = blank(row["Title"]);
    if (!title) return;
    const contactName = blank(row["Associated contact"]);
    // Shown as initials then the name in lower case, for example "MW melissa williams".
    const plainName = contactName?.replace(/^[A-Z]{1,2}\s+(?=\S)/, "").toLowerCase();
    const matches = plainName ? (byName.get(plainName) ?? []) : [];
    if (matches.length !== 1) {
      unlinked++;
      if (contactName) {
        warnings.push(
          `Task "${title}": ${matches.length ? "more than one contact is" : "no contact is"} named "${contactName}", so it was imported without a contact.`,
        );
      }
    }
    tasks.push({
      ghlId: `export:task:${index + 1}`,
      title,
      body: blank(row["Description"]),
      contactGhlId: matches.length === 1 ? matches[0] : null,
      dueDate: date(row["Due date (CST)"], `task "${title}"`),
    });
  });
  if (tasks.length) {
    warnings.push(
      `The export does not say which of the ${tasks.length} tasks were already done, so all are imported as open${unlinked ? ` (${unlinked} without a contact)` : ""}.`,
    );
  }

  return { timeZone, fields, builtInFields, tags, customValues, pipeline, stageTotals, contacts, opportunities, tasks, warnings, missingFiles };
}

// ------------------------------------------------------------------ apply

export type ImportResult = { created: Record<string, number>; updated: Record<string, number> };

async function requireAdmin(client: PoolClient, actor: Actor) {
  const admin = await client.query(
    "select 1 from location_users where location_id = $1 and user_id = $2 and role = 'admin'",
    [actor.locationId, actor.userId],
  );
  if (!admin.rowCount) throw new ImportError("Only an admin can import.");
}

/** Step 2: write the plan. One transaction: it all lands or none of it does. */
export async function applyImport(db: Db, actor: Actor, plan: ImportPlan): Promise<ImportResult> {
  if (plan.missingFiles.length) throw new ImportError(`These files are missing: ${plan.missingFiles.join(", ")}.`);
  const created: Record<string, number> = {};
  const updated: Record<string, number> = {};
  const loc = actor.locationId;

  // Runs as the system because it sets original dates and marks the event
  // log, which no signed-in person may do. The admin check comes first.
  return db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    await client.query("select pg_advisory_xact_lock(hashtext('import:' || $1))", [loc]);
    const firstEvent = await client.query("select coalesce(max(id), 0)::text as id from events");

    /** Runs an upsert that returns `inserted`, and counts it. */
    const upsert = async (what: string, sql: string, params: unknown[]) => {
      const result = await client.query(sql, params);
      const row = result.rows[0];
      if (row) (row.inserted ? created : updated)[what] = ((row.inserted ? created : updated)[what] ?? 0) + 1;
      return row?.id as string | undefined;
    };

    // custom fields and their folders
    const fieldIds = new Map<string, string>();
    let position = 0;
    for (const field of plan.fields) {
      let folderId: string | null = null;
      if (field.folder) {
        const folder = await client.query(
          `insert into custom_fields (location_id, object_key, is_folder, name, field_key)
           values ($1, $2, true, $3, $4)
           on conflict (location_id, field_key) do update set name = excluded.name returning id`,
          [loc, field.object, field.folder, `${field.object}.${field.folder.toLowerCase().replace(/[^a-z0-9]+/g, "_")}__folder`],
        );
        folderId = folder.rows[0].id;
      }
      // Choices already added by hand are kept; new ones are added after them.
      const id = await upsert(
        "custom fields",
        `insert into custom_fields (location_id, object_key, parent_id, name, field_key, data_type, options, position)
         values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8)
         on conflict (location_id, field_key) do update
           set name = excluded.name, parent_id = excluded.parent_id, data_type = excluded.data_type,
               options = (select coalesce(jsonb_agg(distinct_option order by first_seen), '[]'::jsonb)
                            from (select value as distinct_option, min(ordinality) as first_seen
                                    from jsonb_array_elements(custom_fields.options || excluded.options) with ordinality
                                   group by value) merged)
         returning id, (xmax = 0) as inserted`,
        [loc, field.object, folderId, field.name, field.key, field.type, JSON.stringify(field.options), position++],
      );
      fieldIds.set(field.key, id!);
    }

    // tags
    const tagIds = new Map<string, string>();
    for (const tag of plan.tags) {
      const id = await upsert(
        "tags",
        `insert into tags (location_id, name) values ($1, $2)
         on conflict (location_id, name) do update set name = tags.name returning id, (xmax = 0) as inserted`,
        [loc, tag],
      );
      tagIds.set(tag, id!);
    }

    // custom values
    for (const value of plan.customValues) {
      await upsert(
        "custom values",
        `insert into custom_values (location_id, name, field_key, value) values ($1, $2, $3, $4)
         on conflict (location_id, field_key) do update set name = excluded.name, value = coalesce(excluded.value, custom_values.value)
         returning id, (xmax = 0) as inserted`,
        [loc, value.name, value.key, value.value],
      );
    }

    // pipeline and stages
    const stageIds = new Map<string, string>();
    let pipelineId: string | null = null;
    if (plan.pipeline) {
      const ghlId = `export:${plan.pipeline.name}`;
      pipelineId = (await upsert(
        "pipelines",
        `insert into pipelines (location_id, ghl_id, name) values ($1, $2, $3)
         on conflict (location_id, ghl_id) do update set name = excluded.name returning id, (xmax = 0) as inserted`,
        [loc, ghlId, plan.pipeline.name],
      ))!;
      for (const [index, stage] of plan.pipeline.stages.entries()) {
        const id = await upsert(
          "pipeline stages",
          `insert into pipeline_stages (location_id, pipeline_id, ghl_id, name, position) values ($1, $2, $3, $4, $5)
           on conflict (location_id, ghl_id) do update set name = excluded.name, position = excluded.position
           returning id, (xmax = 0) as inserted`,
          [loc, pipelineId, `${ghlId}:${stage}`, stage, index],
        );
        stageIds.set(stage, id!);
      }
    }

    // contacts
    const contactIds = new Map<string, string>();
    for (const contact of plan.contacts) {
      const dndSettings = Object.fromEntries(contact.dndChannels.map((channel) => [channel, { status: "active" }]));
      const id = (await upsert(
        "contacts",
        `insert into contacts (location_id, ghl_id, first_name, last_name, email, phone, source, type, address1, city, state,
                               postal_code, country, timezone, dnd, dnd_settings, date_added)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16::jsonb, coalesce($17, now()))
         on conflict (location_id, ghl_id) do update
           set first_name = excluded.first_name, last_name = excluded.last_name, email = excluded.email,
               phone = excluded.phone, source = excluded.source, type = excluded.type, address1 = excluded.address1,
               city = excluded.city, state = excluded.state, postal_code = excluded.postal_code,
               country = excluded.country, timezone = excluded.timezone, dnd = excluded.dnd,
               dnd_settings = excluded.dnd_settings, date_added = excluded.date_added
         returning id, (xmax = 0) as inserted`,
        [
          loc,
          contact.ghlId,
          contact.firstName,
          contact.lastName,
          contact.email,
          contact.phone,
          contact.source,
          contact.type,
          contact.address1,
          contact.city,
          contact.state,
          contact.postalCode,
          contact.country,
          contact.timezone,
          contact.dnd,
          JSON.stringify(dndSettings),
          contact.dateAdded,
        ],
      ))!;
      contactIds.set(contact.ghlId, id);

      for (const tag of contact.tags) {
        await client.query(
          "insert into contact_tags (contact_id, tag_id, location_id) values ($1, $2, $3) on conflict do nothing",
          [id, tagIds.get(tag), loc],
        );
      }
      for (const [key, value] of Object.entries(contact.fields)) {
        const field = plan.fields.find((candidate) => candidate.key === key)!;
        const stored = field.type === "CHECKBOX" || field.type === "MULTIPLE_OPTIONS" ? [value] : value;
        await client.query(
          `insert into contact_custom_field_values (contact_id, custom_field_id, location_id, value)
           values ($1, $2, $3, $4::jsonb)
           on conflict (contact_id, custom_field_id) do update set value = excluded.value`,
          [id, fieldIds.get(key), loc, JSON.stringify(stored)],
        );
      }
      if (contact.attribution) {
        await client.query(
          `insert into contact_attributions (location_id, contact_id, kind, session_source, campaign, medium)
           values ($1, $2, 'first', $3, $4, $5)
           on conflict (contact_id, kind) do update
             set session_source = excluded.session_source, campaign = excluded.campaign, medium = excluded.medium`,
          [loc, id, contact.attribution.source, contact.attribution.campaign, contact.attribution.medium],
        );
      }
      if (contact.note) {
        await upsert(
          "notes",
          `insert into notes (location_id, contact_id, ghl_id, body) values ($1, $2, $3, $4)
           on conflict (location_id, ghl_id) do update set body = excluded.body returning id, (xmax = 0) as inserted`,
          [loc, id, `export:note:${contact.ghlId}`, contact.note],
        );
      }
    }

    // opportunities
    for (const opportunity of plan.opportunities) {
      await upsert(
        "opportunities",
        `insert into opportunities (location_id, ghl_id, name, contact_id, pipeline_id, pipeline_stage_id, status,
                                    monetary_value, source, created_at, last_status_change_at, last_stage_change_at)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, coalesce($10, now()), coalesce($11, $10, now()), coalesce($12, $10, now()))
         on conflict (location_id, ghl_id) do update
           set name = excluded.name, pipeline_stage_id = excluded.pipeline_stage_id, status = excluded.status,
               monetary_value = excluded.monetary_value, source = excluded.source, created_at = excluded.created_at
         returning id, (xmax = 0) as inserted`,
        [
          loc,
          opportunity.ghlId,
          opportunity.name,
          contactIds.get(opportunity.contactGhlId),
          pipelineId,
          stageIds.get(opportunity.stage),
          opportunity.status,
          opportunity.value,
          opportunity.source,
          opportunity.createdAt,
          opportunity.lastStatusChangeAt,
          opportunity.lastStageChangeAt,
        ],
      );
    }

    // tasks
    for (const task of plan.tasks) {
      await upsert(
        "tasks",
        `insert into tasks (location_id, ghl_id, contact_id, title, body, due_date) values ($1, $2, $3, $4, $5, $6)
         on conflict (location_id, ghl_id) do update
           set contact_id = excluded.contact_id, title = excluded.title, body = excluded.body, due_date = excluded.due_date
         returning id, (xmax = 0) as inserted`,
        [loc, task.ghlId, task.contactGhlId ? contactIds.get(task.contactGhlId) : null, task.title, task.body, task.dueDate],
      );
    }

    // Everything the import just logged is marked, so automations never
    // treat 91 old leads as 91 new ones, and "created" keeps its real date.
    await client.query(
      `update events e
          set payload = e.payload || '{"imported": true}'::jsonb,
              occurred_at = case
                when e.type = 'ContactCreate' then coalesce((select c.date_added from contacts c where c.id = e.object_id), e.occurred_at)
                when e.type = 'OpportunityCreate' then coalesce((select o.created_at from opportunities o where o.id = e.object_id), e.occurred_at)
                else e.occurred_at end
        where e.location_id = $1 and e.id > $2::bigint`,
      [loc, firstEvent.rows[0].id],
    );

    return { created, updated };
  });
}

// -------------------------------------------------------------- reconcile

export type Check = { what: string; expected: string; found: string; ok: boolean };

/**
 * Counts what is in the database for everything in the plan and compares it
 * with the files, including the old system's own count and dollar total for
 * each pipeline stage (a figure the import never reads when writing).
 */
export async function reconcile(db: Db, actor: Actor, plan: ImportPlan): Promise<Check[]> {
  const loc = actor.locationId;
  return db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    const checks: Check[] = [];
    const check = (what: string, expected: string | number, found: string | number) =>
      checks.push({ what, expected: String(expected), found: String(found), ok: String(expected) === String(found) });
    const count = async (sql: string, params: unknown[] = []) =>
      (await client.query(`select count(*)::int as n from ${sql}`, [loc, ...params])).rows[0].n as number;
    const ids = (list: { ghlId: string }[]) => list.map((item) => item.ghlId);

    const contactIds = ids(plan.contacts);
    check("Contacts", plan.contacts.length, await count("contacts where location_id = $1 and ghl_id = any($2)", [contactIds]));
    check(
      "Contacts with an email",
      plan.contacts.filter((c) => c.email).length,
      await count("contacts where location_id = $1 and ghl_id = any($2) and email is not null", [contactIds]),
    );
    check(
      "Contacts with a phone number",
      plan.contacts.filter((c) => c.phone).length,
      await count("contacts where location_id = $1 and ghl_id = any($2) and phone is not null", [contactIds]),
    );
    check(
      "Contacts with do not disturb on a channel",
      plan.contacts.filter((c) => c.dndChannels.length).length,
      await count("contacts where location_id = $1 and ghl_id = any($2) and dnd_settings <> '{}'::jsonb", [contactIds]),
    );
    check(
      "Tags put on contacts",
      plan.contacts.reduce((sum, c) => sum + new Set(c.tags).size, 0),
      await count("contact_tags ct join contacts c on c.id = ct.contact_id where c.location_id = $1 and c.ghl_id = any($2)", [contactIds]),
    );
    check(
      "Custom field answers",
      plan.contacts.reduce((sum, c) => sum + Object.keys(c.fields).length, 0),
      await count(
        "contact_custom_field_values v join contacts c on c.id = v.contact_id where c.location_id = $1 and c.ghl_id = any($2)",
        [contactIds],
      ),
    );
    check(
      "Contacts with an ad source",
      plan.contacts.filter((c) => c.attribution).length,
      await count("contact_attributions a join contacts c on c.id = a.contact_id where c.location_id = $1 and c.ghl_id = any($2)", [contactIds]),
    );
    check(
      "Notes",
      plan.contacts.filter((c) => c.note).length,
      await count("notes where location_id = $1 and ghl_id = any($2)", [plan.contacts.filter((c) => c.note).map((c) => `export:note:${c.ghlId}`)]),
    );
    check("Tags", plan.tags.length, await count("tags where location_id = $1 and name::text = any($2)", [plan.tags]));
    check(
      "Custom fields",
      plan.fields.length,
      await count("custom_fields where location_id = $1 and not is_folder and field_key = any($2)", [plan.fields.map((f) => f.key)]),
    );
    check(
      "Custom values",
      plan.customValues.length,
      await count("custom_values where location_id = $1 and field_key = any($2)", [plan.customValues.map((v) => v.key)]),
    );
    check("Tasks", plan.tasks.length, await count("tasks where location_id = $1 and ghl_id = any($2)", [ids(plan.tasks)]));
    check(
      "Tasks linked to a contact",
      plan.tasks.filter((t) => t.contactGhlId).length,
      await count("tasks where location_id = $1 and ghl_id = any($2) and contact_id is not null", [ids(plan.tasks)]),
    );

    const opportunityIds = ids(plan.opportunities);
    check("Opportunities", plan.opportunities.length, await count("opportunities where location_id = $1 and ghl_id = any($2)", [opportunityIds]));
    for (const status of ["open", "won", "lost", "abandoned"] as const) {
      const expected = plan.opportunities.filter((o) => o.status === status).length;
      if (expected) {
        check(`Opportunities ${status}`, expected, await count("opportunities where location_id = $1 and ghl_id = any($2) and status = $3", [opportunityIds, status]));
      }
    }

    // Against the old board's own figures per stage.
    const stages = await client.query(
      `select s.name, count(o.id)::int as n, coalesce(sum(o.monetary_value), 0)::float8 as total
         from pipeline_stages s
         left join opportunities o on o.pipeline_stage_id = s.id and o.ghl_id = any($2) and o.deleted_at is null
        where s.location_id = $1
          -- Only the imported pipeline: another pipeline may reuse a stage name.
          and s.pipeline_id = (select id from pipelines where location_id = $1 and ghl_id = $3)
        group by s.id`,
      [loc, opportunityIds, `export:${plan.pipeline?.name ?? ""}`],
    );
    const found = new Map(stages.rows.map((row) => [row.name as string, row]));
    const dollars = (value: number) => value.toLocaleString("en-US", { style: "currency", currency: "USD" });
    for (const stage of plan.stageTotals) {
      const row = found.get(stage.stage);
      check(
        `Stage "${stage.stage}" on the old board`,
        `${stage.count} worth ${dollars(stage.total)}`,
        `${row?.n ?? 0} worth ${dollars(row?.total ?? 0)}`,
      );
    }
    return checks;
  });
}
