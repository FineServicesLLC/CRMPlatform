import { Pool, type PoolClient } from "pg";

/**
 * Database access for the app.
 *
 * Every request that acts for a signed-in person goes through `withUser`,
 * which runs the queries as the restricted "authenticated" role and tells the
 * database who the person is. Row level security then decides what they can
 * see and change, so a missing check in a screen cannot leak another
 * business's records.
 *
 * `asSystem` is for work with no person behind it (imports, scheduled jobs,
 * incoming webhooks). It bypasses row level security and must never be given
 * values that came from a browser without checking them first.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Db = {
  withUser: <T>(userId: string, run: (client: PoolClient) => Promise<T>) => Promise<T>;
  asVisitor: <T>(run: (client: PoolClient) => Promise<T>) => Promise<T>;
  asSystem: <T>(run: (client: PoolClient) => Promise<T>) => Promise<T>;
  end: () => Promise<void>;
};

export function createDb(connectionString: string): Db {
  const pool = new Pool({ connectionString });

  const inTransaction = async <T>(
    prepare: ((client: PoolClient) => Promise<void>) | null,
    run: (client: PoolClient) => Promise<T>,
  ): Promise<T> => {
    const client = await pool.connect();
    try {
      await client.query("begin");
      if (prepare) await prepare(client);
      const result = await run(client);
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  };

  return {
    withUser: (userId, run) => {
      if (!UUID.test(userId)) throw new Error("withUser needs a user id");
      return inTransaction(async (client) => {
        // "local" ends with the transaction, so the next request on this
        // pooled connection starts with no identity.
        await client.query("set local role authenticated");
        await client.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
      }, run);
    },
    asVisitor: (run) =>
      inTransaction(async (client) => {
        await client.query("set local role anon");
        await client.query("select set_config('request.jwt.claim.sub', '', true)");
      }, run),
    asSystem: (run) => inTransaction(null, run),
    end: () => pool.end(),
  };
}

let shared: Db | undefined;

/** The app's database, from DATABASE_URL. */
export function db(): Db {
  if (!shared) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    shared = createDb(url);
  }
  return shared;
}
