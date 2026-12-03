import type { Actor } from "./contacts";
import type { Db } from "./db";

/**
 * One-click export: everything the business owns, so the data is never
 * locked in. Admins only. Read as the signed-in person, so row level
 * security still applies on top of the business filter.
 */

export class ExportError extends Error {}

export type FullExport = {
  exportedAt: string;
  business: Record<string, unknown>;
  /** Table name -> its rows for this business. */
  tables: Record<string, Record<string, unknown>[]>;
};

async function requireAdmin(db: Db, actor: Actor) {
  const ok = await db.withUser(actor.userId, async (client) => {
    const result = await client.query("select public.is_location_admin($1) as ok", [actor.locationId]);
    return result.rows[0].ok as boolean;
  });
  if (!ok) throw new ExportError("Only an admin can export.");
}

/**
 * Every table that belongs to a business has a location_id column, so the
 * list is read from the database itself: a table added later is exported
 * without anyone remembering to add it here.
 */
export async function exportEverything(db: Db, actor: Actor): Promise<FullExport> {
  await requireAdmin(db, actor);
  return db.withUser(actor.userId, async (client) => {
    const names = await client.query(
      `select c.table_name
         from information_schema.columns c
         join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
        where c.table_schema = 'public' and c.column_name = 'location_id' and t.table_type = 'BASE TABLE'
        order by c.table_name`,
    );
    const tables: FullExport["tables"] = {};
    for (const { table_name: table } of names.rows as { table_name: string }[]) {
      if (!/^[a-z_][a-z0-9_]*$/.test(table)) continue;
      const rows = await client.query(`select * from public."${table}" where location_id = $1`, [actor.locationId]);
      tables[table] = rows.rows;
    }
    // People are shared across businesses, so they are picked by membership.
    const staff = await client.query(
      "select u.* from users u join location_users lu on lu.user_id = u.id where lu.location_id = $1 order by u.id",
      [actor.locationId],
    );
    tables.users = staff.rows;
    const business = await client.query("select * from locations where id = $1", [actor.locationId]);
    return { exportedAt: new Date().toISOString(), business: business.rows[0] ?? {}, tables };
  });
}

/** Contacts as a spreadsheet, with tags and each custom field as a column. */
export async function exportContactsCsv(db: Db, actor: Actor): Promise<string> {
  await requireAdmin(db, actor);
  return db.withUser(actor.userId, async (client) => {
    const fields = await client.query(
      "select id, name from custom_fields where location_id = $1 and object_key = 'contact' and not is_folder order by position, name",
      [actor.locationId],
    );
    const rows = await client.query(
      `select c.id, c.first_name, c.last_name, c.email::text as email, c.phone, c.company_name, c.type, c.source,
              c.address1, c.city, c.state, c.postal_code, c.country, c.dnd, c.date_added,
              coalesce((select string_agg(t.name::text, ', ' order by t.name)
                          from contact_tags ct join tags t on t.id = ct.tag_id where ct.contact_id = c.id), '') as tags,
              coalesce((select jsonb_object_agg(v.custom_field_id, v.value)
                          from contact_custom_field_values v where v.contact_id = c.id), '{}') as fields
         from contacts c
        where c.location_id = $1 and c.deleted_at is null
        order by c.date_added, c.id`,
      [actor.locationId],
    );
    const header = [
      "Contact ID", "First name", "Last name", "Email", "Phone", "Business name", "Contact type", "Contact source",
      "Street address", "City", "State", "Postal code", "Country", "DND", "Created", "Tags",
      ...fields.rows.map((field) => field.name as string),
    ];
    const body = rows.rows.map((row) => [
      row.id, row.first_name, row.last_name, row.email, row.phone, row.company_name, row.type, row.source,
      row.address1, row.city, row.state, row.postal_code, row.country, row.dnd ? "Yes" : "No", row.date_added, row.tags,
      ...fields.rows.map((field) => row.fields[field.id]),
    ]);
    return toCsv([header, ...body]);
  });
}

export async function exportOpportunitiesCsv(db: Db, actor: Actor): Promise<string> {
  await requireAdmin(db, actor);
  return db.withUser(actor.userId, async (client) => {
    const rows = await client.query(
      `select o.id, o.name, c.name as contact, c.email::text as email, c.phone, p.name as pipeline, s.name as stage,
              o.status, o.monetary_value, o.source, o.created_at, o.last_stage_change_at, o.last_status_change_at
         from opportunities o
         join contacts c on c.id = o.contact_id
         join pipelines p on p.id = o.pipeline_id
         join pipeline_stages s on s.id = o.pipeline_stage_id
        where o.location_id = $1 and o.deleted_at is null and c.deleted_at is null
        order by o.created_at, o.id`,
      [actor.locationId],
    );
    return toCsv([
      ["Opportunity ID", "Opportunity name", "Contact", "Contact's email", "Contact's phone", "Pipeline", "Stage", "Status",
       "Value", "Source", "Created", "Last stage change", "Last status change"],
      ...rows.rows.map((row) => [
        row.id, row.name, row.contact, row.email, row.phone, row.pipeline, row.stage, row.status,
        row.monetary_value, row.source, row.created_at, row.last_stage_change_at, row.last_status_change_at,
      ]),
    ]);
  });
}

function cell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let text: string;
  if (value instanceof Date) text = value.toISOString();
  else if (Array.isArray(value)) text = value.join(", ");
  else if (typeof value === "object") text = JSON.stringify(value);
  else text = String(value);
  // A cell that starts like a formula would run when opened in a spreadsheet.
  // Phone numbers (+1312...) are safe and kept as they are.
  if (/^[=@\t\r]/.test(text) || (/^[+-]/.test(text) && !/^[+-]?[\d\s().-]+$/.test(text))) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Rows to CSV text that Excel and Google Sheets open correctly. */
export function toCsv(rows: unknown[][]): string {
  return `﻿${rows.map((row) => row.map(cell).join(",")).join("\r\n")}\r\n`;
}
