import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

let db: TestDb;
let s: Seed;

beforeAll(async () => {
  db = await createTestDb();
  s = await seed(db);
  await db.admin.query(
    "insert into contacts (location_id, first_name) values ($1, 'A'), ($2, 'B')",
    [s.locationA, s.locationB],
  );
});

afterAll(() => db.close());

const whoAmI = (client: { query: (sql: string) => Promise<{ rows: { role: string; uid: string | null }[] }> }) =>
  client.query("select current_user as role, auth.uid() as uid").then((r) => r.rows[0]);

describe("database access layer", () => {
  it("runs a signed-in request as the restricted role with that person's id", async () => {
    expect(await db.as(s.owner, whoAmI)).toEqual({ role: "authenticated", uid: s.owner });
  });

  it("runs a signed-out request with no identity", async () => {
    expect(await db.as(null, whoAmI)).toEqual({ role: "anon", uid: null });
  });

  it("never carries one person's identity into the next request", async () => {
    // Many requests share a small pool of connections. Alternate two people
    // and a visitor and check each sees only their own business every time.
    const seen = await Promise.all(
      Array.from({ length: 30 }, (_, i) => {
        const user = [s.owner, s.outsider][i % 2];
        return db.as(user, async (c) => ({
          user,
          names: (await c.query("select first_name from contacts")).rows.map((r) => r.first_name),
        }));
      }),
    );
    for (const { user, names } of seen) {
      expect(names).toEqual([user === s.owner ? "A" : "B"]);
    }
  });

  it("drops the identity when a request fails part-way", async () => {
    await expect(
      db.as(s.owner, (c) => c.query("select * from table_that_does_not_exist")),
    ).rejects.toThrow();
    const after = await db.as(null, whoAmI);
    expect(after).toEqual({ role: "anon", uid: null });
  });

  it("undoes everything in a request that fails", async () => {
    await expect(
      db.as(s.owner, async (c) => {
        await c.query("insert into contacts (location_id, first_name) values ($1, 'Half')", [
          s.locationA,
        ]);
        throw new Error("later step failed");
      }),
    ).rejects.toThrow("later step failed");
    const half = await db.admin.query("select 1 from contacts where first_name = 'Half'");
    expect(half.rowCount).toBe(0);
  });

  it("refuses anything that is not a user id", async () => {
    expect(() => db.as("1; drop table contacts", whoAmI)).toThrow(/user id/);
  });
});
