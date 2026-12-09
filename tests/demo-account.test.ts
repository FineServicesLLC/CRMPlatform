import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb, type TestDb } from "./helpers/db";

vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ set() {} }) }));

let db: TestDb;
let accounts: typeof import("../src/lib/accounts");
let authModule: typeof import("../src/lib/auth");
let appDb: typeof import("../src/lib/db");
let ownerId: string;
let ownerLocation: string;
let demo: { userId: string; locationId: string };

const demoLogin = { email: "Demo@Example.test", password: "practice only 1234" };

beforeAll(async () => {
  db = await createTestDb();
  process.env.DATABASE_URL = db.url;
  process.env.BETTER_AUTH_SECRET = "test-secret-test-secret-test-secret-1234";
  process.env.BETTER_AUTH_URL = "http://localhost:3000";
  accounts = await import("../src/lib/accounts");
  authModule = await import("../src/lib/auth");
  appDb = await import("../src/lib/db");
  const owner = await accounts.createOwner({
    name: "Pat Owner",
    email: "pat@example.test",
    password: "correct horse battery",
    businessName: "Example Floors",
  });
  ownerId = owner.userId;
  ownerLocation = owner.locationId;
  await db.admin.query(
    "insert into contacts (location_id, first_name, last_name) values ($1, 'Real', 'Customer')",
    [ownerLocation],
  );
});

afterAll(async () => {
  await authModule.closeAuth();
  await appDb.db().end();
  await db.close();
});

describe("demo account", () => {
  it("refuses a short password and a bad email", async () => {
    await expect(accounts.createDemoAccount(ownerId, { ...demoLogin, password: "short" })).rejects.toThrow(/at least 12/);
    await expect(accounts.createDemoAccount(ownerId, { ...demoLogin, email: "nope" })).rejects.toThrow(/valid email/);
  });

  it("gives the site owner a separate business with made-up customers", async () => {
    demo = await accounts.createDemoAccount(ownerId, demoLogin);
    expect(demo.locationId).not.toBe(ownerLocation);
    const counts = await db.admin.query(
      `select (select count(*)::int from contacts where location_id = $1) as contacts,
              (select count(*)::int from opportunities where location_id = $1) as jobs,
              (select count(*)::int from pipeline_stages where location_id = $1) as stages`,
      [demo.locationId],
    );
    expect(counts.rows[0]).toEqual({ contacts: 8, jobs: 8, stages: 4 });
  });

  it("can sign in, and sees only the practice business", async () => {
    const session = await authModule.auth().api.signInEmail({
      body: { email: demoLogin.email.toLowerCase(), password: demoLogin.password },
    });
    expect(session.user.id).toBe(demo.userId);
    const seen = await appDb.db().withUser(demo.userId, async (client) => {
      const contacts = await client.query("select last_name, location_id from contacts");
      const businesses = await client.query("select id from locations");
      return { contacts: contacts.rows, businesses: businesses.rows.map((row) => row.id) };
    });
    expect(seen.contacts).toHaveLength(8);
    expect(seen.contacts.every((row) => row.location_id === demo.locationId)).toBe(true);
    expect(seen.contacts.some((row) => row.last_name === "Customer")).toBe(false);
    expect(seen.businesses).toEqual([demo.locationId]);
  });

  it("does not let the demo sign-in, or the same email twice, create another", async () => {
    expect(await accounts.isSiteOwner(ownerId)).toBe(true);
    expect(await accounts.isSiteOwner(demo.userId)).toBe(false);
    await expect(
      accounts.createDemoAccount(demo.userId, { email: "third@example.test", password: demoLogin.password }),
    ).rejects.toThrow(/Only the site owner/);
    await expect(accounts.createDemoAccount(ownerId, demoLogin)).rejects.toThrow(/already has a sign-in/);
  });
});
