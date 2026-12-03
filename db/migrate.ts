import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { Client } from "pg";

const MIGRATIONS_DIR = join(__dirname, "migrations");

/**
 * Applies every migration file that has not been applied yet, oldest first.
 * Each file runs in its own transaction and is recorded in
 * public.schema_migrations, so running this twice changes nothing.
 * Returns the names of the files it applied.
 */
export async function migrate(client: Client): Promise<string[]> {
  await client.query(
    `create table if not exists public.schema_migrations (
       name        text primary key,
       applied_at  timestamptz not null default now()
     )`,
  );
  await client.query("alter table public.schema_migrations enable row level security");
  const done = new Set(
    (await client.query("select name from public.schema_migrations")).rows.map((r) => r.name),
  );

  const applied: string[] = [];
  for (const file of readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith(".sql")).sort()) {
    if (done.has(file)) continue;
    await client.query("begin");
    try {
      await client.query(readFileSync(join(MIGRATIONS_DIR, file), "utf8"));
      await client.query("insert into public.schema_migrations (name) values ($1)", [file]);
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw new Error(`Migration ${file} failed: ${(error as Error).message}`, { cause: error });
    }
    applied.push(file);
  }
  return applied;
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("Set DATABASE_URL to the database to migrate.");
    process.exit(1);
  }
  const client = new Client({ connectionString: url });
  await client.connect();
  try {
    const applied = await migrate(client);
    console.log(applied.length ? `Applied: ${applied.join(", ")}` : "Already up to date.");
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
