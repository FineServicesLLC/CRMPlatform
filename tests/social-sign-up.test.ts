import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createTestDb, type TestDb } from "./helpers/db";

vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ set() {} }) }));

let db: TestDb;
let accounts: typeof import("../src/lib/accounts");
let authModule: typeof import("../src/lib/auth");
let appDb: typeof import("../src/lib/db");
let owner: { userId: string; locationId: string };

beforeAll(async () => {
  db = await createTestDb();
  process.env.DATABASE_URL = db.url;
  process.env.BETTER_AUTH_SECRET = "test-secret-test-secret-test-secret-1234";
  process.env.BETTER_AUTH_URL = "http://localhost:3000";
  accounts = await import("../src/lib/accounts");
  authModule = await import("../src/lib/auth");
  appDb = await import("../src/lib/db");
  owner = await accounts.createOwner({
    name: "Pat Owner",
    email: "pat@example.test",
    password: "correct horse battery",
    businessName: "Example Floors",
  });
});

afterAll(async () => {
  await authModule.closeAuth();
  await appDb.db().end();
  await db.close();
});

const memberships = async (userId: string) =>
  (
    await db.admin.query(
      "select lu.location_id, lu.role, l.name from location_users lu join locations l on l.id = lu.location_id where lu.user_id = $1",
      [userId],
    )
  ).rows;

describe("first Google or Apple sign-in", () => {
  it("gives a new person their own empty business, not the owner's", async () => {
    // The same call Better Auth makes when Google or Apple returns an unknown email.
    const context = await authModule.auth().$context;
    const { user } = await context.internalAdapter.createOAuthUser(
      { email: "Tester@Example.test", name: "Orion Tester", emailVerified: true },
      { providerId: "google", accountId: "google-sub-123" },
    );

    let rows: { location_id: string; role: string; name: string }[] = [];
    for (let tries = 0; tries < 20 && rows.length === 0; tries++) {
      rows = await memberships(user.id);
      if (!rows.length) await new Promise((r) => setTimeout(r, 50));
    }
    expect(rows).toHaveLength(1);
    expect(rows[0].role).toBe("admin");
    expect(rows[0].name).toBe("Orion Tester's business");
    expect(rows[0].location_id).not.toBe(owner.locationId);

    const contacts = await db.admin.query("select count(*)::int as n from contacts where location_id = $1", [rows[0].location_id]);
    expect(contacts.rows[0].n).toBe(0);
    // A plain starter pipeline, nothing borrowed from anyone else's business.
    const pipelines = await db.admin.query(
      `select p.name, array_agg(s.name order by s.position) as stages
         from pipelines p join pipeline_stages s on s.pipeline_id = p.id
        where p.location_id = $1 group by p.id`,
      [rows[0].location_id],
    );
    expect(pipelines.rows).toEqual([{ name: "Sales", stages: ["New lead", "Contacted", "Quote sent", "Scheduled", "Done"] }]);
    expect(await memberships(owner.userId)).toHaveLength(1);
  });

  it("does nothing for someone who already belongs to a business", async () => {
    await accounts.giveOwnBusiness({ id: owner.userId, email: "pat@example.test" });
    const rows = await memberships(owner.userId);
    expect(rows).toHaveLength(1);
    expect(rows[0].location_id).toBe(owner.locationId);
  });
});
