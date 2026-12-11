import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb, type TestDb } from "./helpers/db";

vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ set() {} }) }));

let db: TestDb;
let accounts: typeof import("../src/lib/accounts");
let authModule: typeof import("../src/lib/auth");
let appDb: typeof import("../src/lib/db");
let keys: typeof import("../src/lib/api-keys");
let read: typeof import("../src/lib/api-read");
let respond: typeof import("../src/lib/api-respond");
let owner: { userId: string; locationId: string };
let other: { userId: string; locationId: string };
let key: string;
let keyId: string;

const ask = (bearer?: string) =>
  new Request("http://localhost/api/v1/leads", bearer ? { headers: { authorization: `Bearer ${bearer}` } } : {});

beforeAll(async () => {
  db = await createTestDb();
  process.env.DATABASE_URL = db.url;
  process.env.BETTER_AUTH_SECRET = "test-secret-".repeat(4);
  process.env.BETTER_AUTH_URL = "http://localhost:3000";
  accounts = await import("../src/lib/accounts");
  authModule = await import("../src/lib/auth");
  appDb = await import("../src/lib/db");
  keys = await import("../src/lib/api-keys");
  read = await import("../src/lib/api-read");
  respond = await import("../src/lib/api-respond");
  owner = await accounts.createOwner({
    name: "Pat Owner",
    email: "pat@example.test",
    password: "correct horse battery",
    businessName: "Example Floors",
  });
  other = await accounts.createDemoAccount(owner.userId, { email: "demo@example.test", password: "practice only 1234" });
  await db.admin.query(
    "insert into contacts (location_id, first_name, last_name, source) values ($1, 'Real', 'Customer', 'Facebook')",
    [owner.locationId],
  );
});

afterAll(async () => {
  await authModule.closeAuth();
  await appDb.db().end();
  await db.close();
});

describe("api keys", () => {
  it("makes a key for an admin and stores only its fingerprint", async () => {
    const made = await keys.createApiKey(appDb.db(), owner, "  Claude ");
    key = made.key;
    keyId = made.id;
    expect(key).toMatch(/^phq_[A-Za-z0-9_-]{43}$/);
    const stored = await db.admin.query("select name, key_hash, key_prefix from api_keys where id = $1", [keyId]);
    expect(stored.rows[0].name).toBe("Claude");
    expect(stored.rows[0].key_hash).toHaveLength(64);
    expect(JSON.stringify(stored.rows[0])).not.toContain(key);
    expect(stored.rows[0].key_prefix).toBe(key.slice(0, 8));
  });

  it("needs a name and an admin", async () => {
    await expect(keys.createApiKey(appDb.db(), owner, "  ")).rejects.toThrow(/name/);
    await db.admin.query("update location_users set role = 'user' where user_id = $1", [other.userId]);
    await expect(keys.createApiKey(appDb.db(), other, "Report")).rejects.toThrow(/admin/);
    await expect(keys.listApiKeys(appDb.db(), other)).rejects.toThrow(/admin/);
    // Someone from another business cannot manage this business's keys either.
    await expect(keys.revokeApiKey(appDb.db(), { userId: other.userId, locationId: owner.locationId }, keyId)).rejects.toThrow(/admin/);
    await db.admin.query("update location_users set role = 'admin' where user_id = $1", [other.userId]);
  });

  it("signed-in people cannot read the key table directly", async () => {
    await expect(db.as(owner.userId, (client) => client.query("select * from api_keys"))).rejects.toThrow(/permission denied/);
  });

  it("answers with data for the right key, and only that business's data", async () => {
    const reply = await respond.withKey(ask(key), (actor) => read.listLeads(appDb.db(), actor));
    expect(reply.status).toBe(200);
    const leads = (await reply.json()) as { name: string; source: string }[];
    expect(leads.map((lead) => lead.name)).toEqual(["Real Customer"]);

    const otherKey = (await keys.createApiKey(appDb.db(), other, "Demo helper")).key;
    const demo = await read.listLeads(appDb.db(), (await keys.actorForKey(appDb.db(), otherKey))!);
    expect(demo).toHaveLength(8);
    expect(demo.some((lead) => lead.name === "Real Customer")).toBe(false);
    // A key cannot be pointed at another business: the reads run as its maker.
    const crossed = await read.listLeads(appDb.db(), { userId: other.userId, locationId: owner.locationId });
    expect(crossed).toEqual([]);
  });

  it("returns the pipeline and honours since and limit", async () => {
    const actor = (await keys.actorForKey(appDb.db(), (await keys.createApiKey(appDb.db(), other, "Second")).key))!;
    const pipelines = await read.listPipelinesWithJobs(appDb.db(), actor);
    expect(pipelines).toHaveLength(1);
    expect(pipelines[0].stages).toHaveLength(4);
    expect(pipelines[0].opportunities).toHaveLength(8);
    expect(await read.listLeads(appDb.db(), actor, { limit: 3 })).toHaveLength(3);
    expect(await read.listLeads(appDb.db(), actor, { since: new Date(Date.now() + 86400000) })).toEqual([]);
  });

  it("refuses a missing, malformed, unknown or turned-off key", async () => {
    const never = () => Promise.reject(new Error("must not read"));
    expect((await respond.withKey(ask(), never)).status).toBe(401);
    expect((await respond.withKey(ask("nope"), never)).status).toBe(401);
    expect((await respond.withKey(ask(`phq_${"A".repeat(43)}`), never)).status).toBe(401);
    await keys.revokeApiKey(appDb.db(), owner, keyId);
    expect((await respond.withKey(ask(key), never)).status).toBe(401);
    const listed = await keys.listApiKeys(appDb.db(), owner);
    expect(listed[0].revokedAt).toBeInstanceOf(Date);
    expect(listed[0].lastUsedAt).toBeInstanceOf(Date);
  });

  it("stops working when its maker leaves the business", async () => {
    const fresh = (await keys.createApiKey(appDb.db(), owner, "Leaver")).key;
    expect(await keys.actorForKey(appDb.db(), fresh)).not.toBeNull();
    await db.admin.query("delete from location_users where user_id = $1 and location_id = $2", [owner.userId, owner.locationId]);
    expect(await keys.actorForKey(appDb.db(), fresh)).toBeNull();
  });

  it("caps the number of working keys", async () => {
    for (let n = 0; n < 3; n++) await keys.createApiKey(appDb.db(), other, `Key ${n}`);
    await expect(keys.createApiKey(appDb.db(), other, "One too many")).rejects.toThrow(/5 working keys/);
  });
});
