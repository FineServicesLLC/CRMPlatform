import type { Db } from "./db";
import { isId, normalizePhone, type Actor } from "./contacts";

/**
 * Custom fields: the extra questions a business keeps about its contacts,
 * opportunities and companies, grouped in folders. Admins define them;
 * everyone in the business can fill them in.
 */

export class FieldError extends Error {}

export const OBJECTS = ["contact", "opportunity", "business"] as const;
export type FieldObject = (typeof OBJECTS)[number];

/** Stored type, with the name people see for it. */
export const FIELD_TYPES = {
  TEXT: "Single line",
  LARGE_TEXT: "Multi line",
  TEXTBOX_LIST: "Text box list",
  NUMERICAL: "Number",
  PHONE: "Phone",
  MONETORY: "Monetary",
  EMAIL: "Email",
  CHECKBOX: "Checkbox",
  SINGLE_OPTIONS: "Dropdown (single)",
  MULTIPLE_OPTIONS: "Dropdown (multiple)",
  RADIO: "Radio select",
  DATE: "Date picker",
  FILE_UPLOAD: "File upload",
} as const;
export type FieldType = keyof typeof FIELD_TYPES;

const WITH_OPTIONS: readonly FieldType[] = ["CHECKBOX", "SINGLE_OPTIONS", "MULTIPLE_OPTIONS", "RADIO"];
const MANY: readonly FieldType[] = ["CHECKBOX", "MULTIPLE_OPTIONS", "TEXTBOX_LIST"];
export const hasOptions = (type: FieldType) => WITH_OPTIONS.includes(type);
export const holdsMany = (type: FieldType) => MANY.includes(type);

export type CustomField = {
  id: string;
  object: FieldObject;
  name: string;
  /** The merge key without braces, for example contact.budget_range. */
  key: string;
  type: FieldType;
  options: string[];
  placeholder: string | null;
  folderId: string | null;
  folderName: string | null;
  position: number;
};

export type FieldValue = string | number | string[];

export type FieldInput = {
  name: string;
  type: string;
  object: string;
  folderName?: string;
  options?: string[];
  placeholder?: string;
};

/** "Budget Range" for a contact becomes contact.budget_range. */
export function fieldKey(object: FieldObject, name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return `${object}.${slug}`;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const toField = (row: any): CustomField => ({
  id: row.id,
  object: row.object_key,
  name: row.name,
  key: row.field_key,
  type: row.data_type,
  options: row.options,
  placeholder: row.placeholder,
  folderId: row.parent_id,
  folderName: row.folder_name,
  position: row.position,
});

const FIELD_SELECT = `
  select f.id, f.object_key, f.name, f.field_key, f.data_type, f.options, f.placeholder, f.parent_id, f.position,
         folder.name as folder_name
    from custom_fields f left join custom_fields folder on folder.id = f.parent_id`;

export async function listFields(db: Db, actor: Actor, object?: FieldObject): Promise<CustomField[]> {
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `${FIELD_SELECT}
        where f.location_id = $1 and not f.is_folder and ($2::text is null or f.object_key = $2)
        order by f.object_key, folder.position nulls first, folder.name nulls first, f.position, f.name`,
      [actor.locationId, object ?? null],
    );
    return result.rows.map(toField);
  });
}

function cleanDefinition(input: FieldInput) {
  const name = input.name.trim();
  if (!name) throw new FieldError("Give the field a name.");
  if (name.length > 120) throw new FieldError("That field name is too long.");
  if (!(input.type in FIELD_TYPES)) throw new FieldError("Choose a field type.");
  if (!(OBJECTS as readonly string[]).includes(input.object)) throw new FieldError("Choose what the field belongs to.");
  const type = input.type as FieldType;
  const options = [...new Set((input.options ?? []).map((option) => option.trim()).filter(Boolean))];
  if (hasOptions(type) && options.length === 0) throw new FieldError("Add at least one option to choose from.");
  return {
    name,
    type,
    object: input.object as FieldObject,
    options: hasOptions(type) ? options : [],
    folderName: input.folderName?.trim() || null,
    placeholder: input.placeholder?.trim() || null,
  };
}

/** Admins only (the database enforces it). Returns the new field's id. */
export async function createField(db: Db, actor: Actor, input: FieldInput): Promise<string> {
  const field = cleanDefinition(input);
  const key = fieldKey(field.object, field.name);
  if (key.endsWith(".")) throw new FieldError("Use letters or numbers in the field name.");

  return db.withUser(actor.userId, async (client) => {
    const admin = await client.query("select public.is_location_admin($1) as ok", [actor.locationId]);
    if (!admin.rows[0].ok) throw new FieldError("Only an admin can change custom fields.");

    const taken = await client.query("select 1 from custom_fields where location_id = $1 and field_key = $2", [
      actor.locationId,
      key,
    ]);
    if (taken.rowCount) throw new FieldError("A field with this name already exists.");

    let folderId: string | null = null;
    if (field.folderName) {
      const folderKey = `${fieldKey(field.object, field.folderName)}__folder`;
      const folder = await client.query(
        `insert into custom_fields (location_id, object_key, is_folder, name, field_key)
         values ($1, $2, true, $3, $4)
         on conflict (location_id, field_key) do update set name = custom_fields.name
         returning id`,
        [actor.locationId, field.object, field.folderName, folderKey],
      );
      folderId = folder.rows[0].id;
    }
    const position = await client.query(
      "select coalesce(max(position), -1) + 1 as next from custom_fields where location_id = $1 and object_key = $2 and not is_folder",
      [actor.locationId, field.object],
    );
    const created = await client.query(
      `insert into custom_fields (location_id, object_key, parent_id, name, field_key, data_type, options, placeholder, position)
       values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9) returning id`,
      [
        actor.locationId,
        field.object,
        folderId,
        field.name,
        key,
        field.type,
        JSON.stringify(field.options),
        field.placeholder,
        position.rows[0].next,
      ],
    );
    return created.rows[0].id as string;
  });
}

/**
 * Changes the name people see. The field's key stays the same, so message
 * templates and imports that use it keep working. Admins only.
 */
export async function renameField(db: Db, actor: Actor, fieldId: string, rawName: string): Promise<void> {
  const name = rawName.trim();
  if (!name) throw new FieldError("Give the field a name.");
  if (name.length > 100) throw new FieldError("Keep the field name under 100 characters.");
  if (!isId(fieldId)) throw new FieldError("That field was not found.");
  await db.withUser(actor.userId, async (client) => {
    const admin = await client.query("select public.is_location_admin($1) as ok", [actor.locationId]);
    if (!admin.rows[0].ok) throw new FieldError("Only an admin can change custom fields.");
    const field = await client.query("select object_key from custom_fields where id = $1 and location_id = $2 and not is_folder", [
      fieldId,
      actor.locationId,
    ]);
    if (!field.rowCount) throw new FieldError("That field was not found.");
    const taken = await client.query(
      "select 1 from custom_fields where location_id = $1 and object_key = $2 and not is_folder and lower(name) = lower($3) and id <> $4",
      [actor.locationId, field.rows[0].object_key, name, fieldId],
    );
    if (taken.rowCount) throw new FieldError("A field with this name already exists.");
    await client.query("update custom_fields set name = $1 where id = $2", [name, fieldId]);
  });
}

/** Deletes a field and every value saved in it. Admins only. */
export async function deleteField(db: Db, actor: Actor, fieldId: string): Promise<void> {
  if (!isId(fieldId)) return;
  await db.withUser(actor.userId, (client) =>
    client.query("delete from custom_fields where id = $1 and location_id = $2 and not is_folder", [
      fieldId,
      actor.locationId,
    ]),
  );
}

/**
 * Checks one typed value against its field. Returns what to store, or null
 * to clear the value.
 */
export function cleanValue(field: Pick<CustomField, "name" | "type" | "options">, raw: string | string[]): FieldValue | null {
  const typed = Array.isArray(raw) ? raw : [raw];
  // A text box list arrives as one box with a line per entry.
  const list = (field.type === "TEXTBOX_LIST" ? typed.flatMap((item) => item.split("\n")) : typed)
    .map((item) => item.trim())
    .filter(Boolean);
  if (list.length === 0) return null;
  const wrong = (what: string) => new FieldError(`${field.name}: ${what}`);

  if (holdsMany(field.type)) {
    if (hasOptions(field.type)) {
      const unknown = list.find((item) => !field.options.includes(item));
      if (unknown) throw wrong(`"${unknown}" is not one of the choices.`);
    }
    return [...new Set(list)];
  }

  const value = list[0];
  switch (field.type) {
    case "NUMERICAL":
    case "MONETORY": {
      const number = Number(value.replace(/[$,\s]/g, ""));
      if (!Number.isFinite(number)) throw wrong("enter a number.");
      return number;
    }
    case "PHONE": {
      const phone = normalizePhone(value);
      if (!phone) throw wrong("that phone number does not look right.");
      return phone;
    }
    case "EMAIL":
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) throw wrong("that email does not look right.");
      return value.toLowerCase();
    case "DATE":
      if (!/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2})?$/.test(value) || Number.isNaN(Date.parse(value))) {
        throw wrong("that date does not look right.");
      }
      return value;
    case "SINGLE_OPTIONS":
    case "RADIO":
      if (!field.options.includes(value)) throw wrong(`"${value}" is not one of the choices.`);
      return value;
    case "FILE_UPLOAD":
      throw wrong("files cannot be attached yet.");
    default:
      return value;
  }
}

/** A contact's custom field values by field id. Empty fields are absent. */
export async function getContactValues(db: Db, actor: Actor, contactId: string): Promise<Record<string, FieldValue>> {
  if (!isId(contactId)) return {};
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      "select custom_field_id, value from contact_custom_field_values where contact_id = $1 and location_id = $2",
      [contactId, actor.locationId],
    );
    return Object.fromEntries(result.rows.map((row) => [row.custom_field_id, row.value]));
  });
}

/**
 * Saves several of a contact's custom fields at once: all or nothing. Fields
 * not named in `raw` are left as they are; a blank value clears the field.
 */
export async function setContactValues(
  db: Db,
  actor: Actor,
  contactId: string,
  raw: Record<string, string | string[]>,
): Promise<void> {
  if (!isId(contactId)) throw new FieldError("That contact was not found.");
  const ids = Object.keys(raw).filter(isId);
  if (ids.length === 0) return;

  await db.withUser(actor.userId, async (client) => {
    const contact = await client.query(
      "select 1 from contacts where id = $1 and location_id = $2 and deleted_at is null",
      [contactId, actor.locationId],
    );
    if (!contact.rowCount) throw new FieldError("That contact was not found.");

    const fields = await client.query(
      `${FIELD_SELECT}
        where f.location_id = $1 and f.object_key = 'contact' and not f.is_folder and f.id = any($2::uuid[])`,
      [actor.locationId, ids],
    );
    for (const field of fields.rows.map(toField)) {
      // Files are attached on their own screen, never through this form.
      if (field.type === "FILE_UPLOAD") continue;
      const value = cleanValue(field, raw[field.id]);
      if (value === null) {
        await client.query("delete from contact_custom_field_values where contact_id = $1 and custom_field_id = $2", [
          contactId,
          field.id,
        ]);
      } else {
        await client.query(
          `insert into contact_custom_field_values (contact_id, custom_field_id, location_id, value)
           values ($1, $2, $3, $4::jsonb)
           on conflict (contact_id, custom_field_id)
           do update set value = excluded.value, date_updated = now()`,
          [contactId, field.id, actor.locationId, JSON.stringify(value)],
        );
      }
    }
  });
}
