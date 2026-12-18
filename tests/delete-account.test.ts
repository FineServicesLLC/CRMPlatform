import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb, type TestDb } from "./helpers/db";

vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ set() {} }) }));

let db: TestDb;
let accounts: typeof import("../src/lib/accounts");
let removal: typeof import("../src/lib/delete-account");
let authModule: typeof import("../src/lib/auth");
let appDb: typeof import("../src/lib/db");
let owner: { userId: string; locationId: string };

const count = async (sql: string, params: unknown[]) => (await db.admin.query(sql, params)).rows[0].n as number;

beforeAll(async () => {
  db = await createTestDb();
  process.env.DATABASE_URL = db.url;
  process.env.BETTER_AUTH_SECRET = "test-secret-test-secret-test-secret-1234";
  process.env.BETTER_AUTH_URL = "http://localhost:3000";
  accounts = await import("../src/lib/accounts");
  removal = await import("../src/lib/delete-account");
  authModule = await import("../src/lib/auth");
  appDb = await import("../src/lib/db");
  owner = await accounts.createOwner({ name: "Pat Owner", email: "pat@example.test", password: "correct horse battery", businessName: "Example Floors" });
});

afterAll(async () => {
  await authModule.closeAuth();
  await appDb.db().end();
  await db.close();
});

async function newUser(email: string) {
  const made = await db.admin.query(`insert into auth.users (name, email, "emailVerified") values ('Someone', $1, true) returning id`, [email]);
  return made.rows[0].id as string;
}

describe("deleting your own account", () => {
  it("never deletes the site owner", async () => {
    const plan = await removal.planAccountDeletion(appDb.db(), owner.userId);
    expect(plan.blocked).toMatch(/site owner/);
    await expect(removal.deleteAccount(appDb.db(), owner.userId, "DELETE")).rejects.toThrow(/site owner/);
    expect(await count("select count(*)::int n from auth.users where id = $1", [owner.userId])).toBe(1);
  });

  it("needs the word DELETE typed", async () => {
    const id = await newUser("typo@example.test");
    await accounts.giveOwnBusiness({ id, email: "typo@example.test" });
    await expect(removal.deleteAccount(appDb.db(), id, "delet")).rejects.toThrow(/Type DELETE/);
  });

  it("deletes a business nobody else is in, with everything in it", async () => {
    const demo = await accounts.createDemoAccount(owner.userId, { email: "demo@example.test", password: "practice only 1234" });
    // A membership plan in use and an opportunity both block a plain delete of a plan or stage.
    const plan = await db.admin.query("insert into membership_plans (location_id, name, price_cents, every) values ($1, 'Yearly', 100, 'year') returning id", [demo.locationId]);
    const contact = await db.admin.query("select id from contacts where location_id = $1 limit 1", [demo.locationId]);
    await db.admin.query("insert into memberships (location_id, plan_id, contact_id, renews_on) values ($1, $2, $3, current_date)", [demo.locationId, plan.rows[0].id, contact.rows[0].id]);
    await db.admin.query(`insert into auth.accounts ("accountId", "providerId", "userId", "refreshToken", "updatedAt") values ('apple-sub', 'apple', $1, 'r-token', now())`, [demo.userId]);
    expect(await count("select count(*)::int n from opportunities where location_id = $1", [demo.locationId])).toBeGreaterThan(0);

    const revoked: string[] = [];
    const env = { APPLE_SERVICES_ID: "svc", APPLE_TEAM_ID: "team", APPLE_KEY_ID: "key", APPLE_PRIVATE_KEY: "x" };
    const result = await removal.deleteAccount(appDb.db(), demo.userId, " delete ", { env, revoke: async (t) => void revoked.push(t) });

    expect(result.deleted).toHaveLength(1);
    expect(revoked).toEqual(["r-token"]);
    expect(await count("select count(*)::int n from auth.users where id = $1", [demo.userId])).toBe(0);
    expect(await count("select count(*)::int n from auth.accounts where \"userId\" = $1", [demo.userId])).toBe(0);
    expect(await count("select count(*)::int n from locations where id = $1", [demo.locationId])).toBe(0);
    expect(await count("select count(*)::int n from contacts where location_id = $1", [demo.locationId])).toBe(0);
    // The owner's business is untouched.
    expect(await count("select count(*)::int n from locations where id = $1", [owner.locationId])).toBe(1);
  });

  it("leaves a shared business in place, and makes a lone admin hand over first", async () => {
    const admin = await newUser("lead@example.test");
    await accounts.giveOwnBusiness({ id: admin, email: "lead@example.test" });
    const loc = (await db.admin.query("select location_id from location_users where user_id = $1", [admin])).rows[0].location_id;
    const crew = await newUser("crew@example.test");
    await db.admin.query("insert into public.users (id, email) values ($1, 'crew@example.test') on conflict do nothing", [crew]);
    await db.admin.query("insert into location_users (location_id, user_id, role) values ($1, $2, 'user')", [loc, crew]);

    await expect(removal.deleteAccount(appDb.db(), admin, "DELETE")).rejects.toThrow(/only admin/);

    await removal.deleteAccount(appDb.db(), crew, "DELETE");
    expect(await count("select count(*)::int n from auth.users where id = $1", [crew])).toBe(0);
    expect(await count("select count(*)::int n from locations where id = $1", [loc])).toBe(1);

    // Alone again, the admin can now delete, and the business goes with them.
    await removal.deleteAccount(appDb.db(), admin, "DELETE");
    expect(await count("select count(*)::int n from locations where id = $1", [loc])).toBe(0);
  });
});
