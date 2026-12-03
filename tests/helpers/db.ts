import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { Client } from "pg";

const ADMIN_URL =
  process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";

const ROOT = join(__dirname, "..", "..");
const MIGRATIONS_DIR = join(ROOT, "supabase", "migrations");

export type TestDb = {
  /** Superuser connection: bypasses row level security, like the service role. */
  admin: Client;
  /** Run queries as a signed-in user (or signed out when userId is null). */
  as: <T>(userId: string | null, run: (client: Client) => Promise<T>) => Promise<T>;
  close: () => Promise<void>;
};

/** Creates a throwaway database and applies every migration to it, in order. */
export async function createTestDb(): Promise<TestDb> {
  const name = `test_${randomBytes(6).toString("hex")}`;
  const server = new Client({ connectionString: ADMIN_URL });
  await server.connect();
  await server.query(`create database ${name}`);

  const url = new URL(ADMIN_URL);
  url.pathname = `/${name}`;
  const admin = new Client({ connectionString: url.toString() });
  await admin.connect();

  await admin.query(readFileSync(join(__dirname, "supabase-shim.sql"), "utf8"));
  for (const file of readdirSync(MIGRATIONS_DIR).sort()) {
    await admin.query(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
  }

  const as: TestDb["as"] = async (userId, run) => {
    await admin.query("begin");
    try {
      await admin.query(`set local role ${userId ? "authenticated" : "anon"}`);
      await admin.query("select set_config('request.jwt.claim.sub', $1, true)", [userId ?? ""]);
      const result = await run(admin);
      await admin.query("commit");
      return result;
    } catch (error) {
      await admin.query("rollback");
      throw error;
    }
  };

  const close = async () => {
    await admin.end();
    await server.query(`drop database ${name} with (force)`);
    await server.end();
  };

  return { admin, as, close };
}

export type Seed = {
  locationA: string;
  locationB: string;
  owner: string;
  rep: string;
  outsider: string;
  pipeline: string;
  stageNew: string;
  stageQuoted: string;
};

/**
 * Two separate businesses. Location A has an owner (admin) and a rep limited
 * to their own assigned records; the outsider belongs only to location B.
 */
export async function seed(db: TestDb): Promise<Seed> {
  const one = async (sql: string, params: unknown[] = []) =>
    (await db.admin.query(sql, params)).rows[0].id as string;

  const locationA = await one("insert into locations (name) values ('Location A') returning id");
  const locationB = await one("insert into locations (name) values ('Location B') returning id");

  const person = async (email: string) => {
    const id = await one("insert into auth.users (email) values ($1) returning id", [email]);
    await db.admin.query("insert into users (id, email) values ($1, $2)", [id, email]);
    return id;
  };
  const owner = await person("owner@a.test");
  const rep = await person("rep@a.test");
  const outsider = await person("outsider@b.test");

  await db.admin.query(
    `insert into location_users (location_id, user_id, role, permissions) values
       ($1, $3, 'admin', '{}'),
       ($1, $4, 'user', '{"assignedDataOnly": true}'),
       ($2, $5, 'admin', '{}')`,
    [locationA, locationB, owner, rep, outsider],
  );

  const pipeline = await one(
    "insert into pipelines (location_id, name) values ($1, 'Sales') returning id",
    [locationA],
  );
  const stage = (name: string, position: number) =>
    one(
      `insert into pipeline_stages (location_id, pipeline_id, name, position)
       values ($1, $2, $3, $4) returning id`,
      [locationA, pipeline, name, position],
    );
  const stageNew = await stage("New lead", 0);
  const stageQuoted = await stage("Quoted", 1);

  return { locationA, locationB, owner, rep, outsider, pipeline, stageNew, stageQuoted };
}
