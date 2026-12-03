import { randomBytes } from "node:crypto";
import { Client, type PoolClient } from "pg";
import { migrate } from "../../db/migrate";
import { createDb } from "../../src/lib/db";

const ADMIN_URL =
  process.env.TEST_DATABASE_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";

export type TestDb = {
  /**
   * The database owner's connection, as the app's system jobs use it. It is
   * not a superuser, the same as on the hosted database.
   */
  admin: Client;
  /** Connection string for this database, as the app would be given it. */
  url: string;
  /** Run queries as a signed-in user, or as a signed-out visitor when null. */
  as: <T>(userId: string | null, run: (client: PoolClient) => Promise<T>) => Promise<T>;
  close: () => Promise<void>;
};

/**
 * Creates a throwaway database owned by a throwaway non-superuser role and
 * applies every migration to it, the way a hosted database is set up.
 */
export async function createTestDb(): Promise<TestDb> {
  const suffix = randomBytes(6).toString("hex");
  const name = `test_${suffix}`;
  const owner = `test_owner_${suffix}`;
  const password = randomBytes(12).toString("hex");

  const server = new Client({ connectionString: ADMIN_URL });
  await server.connect();
  await server.query(`create role ${owner} login createrole password '${password}'`);
  await server.query(`create database ${name} owner ${owner}`);

  const url = new URL(ADMIN_URL);
  url.pathname = `/${name}`;
  url.username = owner;
  url.password = password;

  const admin = new Client({ connectionString: url.toString() });
  await admin.connect();
  await migrate(admin);
  // The API roles are shared by every database on the test server, so another
  // test's owner may have created them. The server grants the step-down here;
  // on a hosted database the migration's own grant does it.
  await server.query(`grant anon, authenticated to ${owner} with set true, inherit false`);

  const app = createDb(url.toString());
  const as: TestDb["as"] = (userId, run) =>
    userId ? app.withUser(userId, run) : app.asVisitor(run);

  const close = async () => {
    await app.end();
    await admin.end();
    // A closed connection can take a moment to go away on the server. Dropping
    // the database while one lingers kills it mid-goodbye, which the test
    // runner reports as an error, so wait for them to leave first.
    for (let attempt = 0; attempt < 100; attempt++) {
      const left = await server.query("select count(*)::int as n from pg_stat_activity where datname = $1", [name]);
      if (left.rows[0].n === 0) break;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    await server.query(`drop database ${name} with (force)`);
    await server.query(`drop role ${owner}`);
    await server.end();
  };

  return { admin, url: url.toString(), as, close };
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
    // The matching staff record in public.users is created by a trigger.
    return one("insert into auth.users (email) values ($1) returning id", [email]);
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
