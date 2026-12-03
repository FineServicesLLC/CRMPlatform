import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./helpers/db";

/**
 * Checks the database against the reference API specification in
 * reference/openapi. Every field the specification defines for an object must
 * either be a column of our table (camelCase becomes snake_case) or be listed
 * below with the place it lives instead. A field added to the specification,
 * or a column dropped from a table, fails this test.
 */

type Mapping = {
  spec: string;
  schema: string;
  table: string;
  /** Fields stored under a different column name. */
  renamed?: Record<string, string>;
  /** Fields that are deliberately not a column, and where they live instead. */
  elsewhere?: Record<string, string>;
};

const MAPPINGS: Mapping[] = [
  {
    spec: "contacts",
    schema: "GetContectByIdSchema",
    table: "contacts",
    elsewhere: {
      emailLowerCase: "email is case-insensitive (citext)",
      firstNameLowerCase: "search index, derived",
      lastNameLowerCase: "search index, derived",
      fullNameLowerCase: "search index, derived",
      tags: "contact_tags",
      customFields: "contact_custom_field_values",
      attributionSource: "contact_attributions (kind = first)",
      lastAttributionSource: "contact_attributions (kind = last)",
      ssn: "not stored: sensitive and unused",
    },
  },
  {
    spec: "contacts",
    schema: "AttributionSource",
    table: "contact_attributions",
  },
  {
    spec: "contacts",
    schema: "TaskSchema",
    table: "tasks",
  },
  {
    spec: "contacts",
    schema: "GetNoteSchema",
    table: "notes",
  },
  {
    spec: "opportunities",
    schema: "SearchOpportunitiesResponseSchema",
    table: "opportunities",
    renamed: { updatedAt: "date_updated" },
    elsewhere: {
      indexVersion: "search engine internals",
      contact: "contacts, joined through contact_id",
      notes: "notes, joined through contact_id",
      tasks: "tasks, joined through contact_id",
      calendarEvents: "appointments (phase 3)",
      customFields: "opportunity_custom_field_values",
    },
  },
  {
    spec: "opportunities",
    schema: "PipelinesResponseSchema",
    table: "pipelines",
    elsewhere: { stages: "pipeline_stages" },
  },
  {
    spec: "opportunities",
    schema: "LostReasonResponseSchema",
    table: "lost_reasons",
    renamed: { createdAt: "date_added", updatedAt: "date_updated" },
  },
  {
    spec: "custom-fields",
    schema: "ICustomField",
    table: "custom_fields",
  },
  {
    spec: "locations",
    schema: "CustomValueSchema",
    table: "custom_values",
  },
  {
    spec: "locations",
    schema: "GetLocationByIdSchema",
    table: "locations",
    elsewhere: { reseller: "agency reselling is out of scope" },
  },
  {
    spec: "users",
    schema: "UserSchema",
    table: "users",
    elsewhere: {
      permissions: "location_users.permissions",
      scopes: "location_users.scopes",
      roles: "location_users.role",
    },
  },
];

const snake = (field: string) => field.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

const loadSpec = (name: string) =>
  JSON.parse(readFileSync(join(__dirname, "..", "reference", "openapi", `${name}.json`), "utf8"));

let db: TestDb;
let columns: Map<string, Set<string>>;
let enums: Map<string, string[]>;

beforeAll(async () => {
  db = await createTestDb();
  columns = new Map();
  const rows = await db.admin.query(
    "select table_name, column_name from information_schema.columns where table_schema = 'public'",
  );
  for (const { table_name, column_name } of rows.rows) {
    if (!columns.has(table_name)) columns.set(table_name, new Set());
    columns.get(table_name)!.add(column_name);
  }
  enums = new Map();
  const labels = await db.admin.query(
    `select t.typname, e.enumlabel from pg_enum e join pg_type t on t.oid = e.enumtypid
     order by e.enumsortorder`,
  );
  for (const { typname, enumlabel } of labels.rows) {
    enums.set(typname, [...(enums.get(typname) ?? []), enumlabel]);
  }
});

afterAll(() => db.close());

describe("database matches the reference specification", () => {
  for (const mapping of MAPPINGS) {
    const { spec, schema, table, renamed = {}, elsewhere = {} } = mapping;
    const fields = Object.keys(loadSpec(spec).components.schemas[schema].properties);

    it(`${table} holds every field of ${spec} ${schema}`, () => {
      const tableColumns = columns.get(table) ?? new Set<string>();
      // The source system's own id is kept in ghl_id; locationId is location_id.
      const missing = fields.filter((field) => {
        if (field in elsewhere) return false;
        const column = renamed[field] ?? snake(field);
        return !tableColumns.has(column);
      });
      expect(missing).toEqual([]);
    });

    it(`${table} has no out-of-date exceptions`, () => {
      const stale = [...Object.keys(elsewhere), ...Object.keys(renamed)].filter(
        (field) => !fields.includes(field),
      );
      expect(stale).toEqual([]);
    });
  }

  it("offers exactly the custom field types the specification allows", () => {
    const allowed = loadSpec("custom-fields").components.schemas.CreateCustomFieldsDTO.properties
      .dataType.enum as string[];
    expect([...enums.get("custom_field_data_type")!].sort()).toEqual([...allowed].sort());
  });

  it("offers exactly the opportunity statuses the specification allows", () => {
    // "all" in the specification is the board's show-everything filter, not a
    // state a single opportunity can be in.
    const allowed = (
      loadSpec("opportunities").components.schemas.UpdateStatusDto.properties.status
        .enum as string[]
    ).filter((status) => status !== "all");
    expect([...enums.get("opportunity_status")!].sort()).toEqual([...allowed].sort());
  });

  it("offers exactly the pipeline colour modes the specification allows", async () => {
    const allowed = loadSpec("opportunities").components.schemas.PipelinesResponseSchema.properties
      .colorRenderMode.enum as string[];
    for (const mode of allowed) {
      await db.admin.query("begin");
      await db.admin.query("insert into locations (id, name) values (gen_random_uuid(), 'x')");
      await db.admin.query(
        `insert into pipelines (location_id, name, color_render_mode)
         select id, 'p', $1 from locations limit 1`,
        [mode],
      );
      await db.admin.query("rollback");
    }
  });
});
