import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

let db: TestDb;
let s: Seed;
let ownersContact: string;
let repsContact: string;
let otherBusinessContact: string;

beforeAll(async () => {
  db = await createTestDb();
  s = await seed(db);
  const contact = async (location: string, firstName: string, assignedTo: string | null) =>
    (
      await db.admin.query(
        `insert into contacts (location_id, first_name, assigned_to)
         values ($1, $2, $3) returning id`,
        [location, firstName, assignedTo],
      )
    ).rows[0].id as string;
  ownersContact = await contact(s.locationA, "Owned", s.owner);
  repsContact = await contact(s.locationA, "Repped", s.rep);
  otherBusinessContact = await contact(s.locationB, "Elsewhere", null);
});

afterAll(() => db.close());

const visibleContacts = (userId: string | null) =>
  db.as(userId, async (c) =>
    (await c.query("select id from contacts order by first_name")).rows.map((r) => r.id),
  );

describe("who can see which contacts", () => {
  it("lets the owner see every contact in their own business and none in another", async () => {
    expect(await visibleContacts(s.owner)).toEqual([ownersContact, repsContact]);
  });

  it("limits an assigned-data-only user to the contacts assigned to them", async () => {
    expect(await visibleContacts(s.rep)).toEqual([repsContact]);
  });

  it("shows a user from another business only that business", async () => {
    expect(await visibleContacts(s.outsider)).toEqual([otherBusinessContact]);
  });

  it("shows a signed-out visitor nothing", async () => {
    await expect(visibleContacts(null)).rejects.toThrow(/permission denied/);
  });
});

describe("who can change what", () => {
  it("refuses a contact written into a business the user does not belong to", async () => {
    await expect(
      db.as(s.outsider, (c) =>
        c.query("insert into contacts (location_id, first_name) values ($1, 'Planted')", [
          s.locationA,
        ]),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("leaves another business's contact untouched by an update", async () => {
    const updated = await db.as(s.outsider, async (c) =>
      (await c.query("update contacts set first_name = 'Hacked' where id = $1", [ownersContact]))
        .rowCount,
    );
    expect(updated).toBe(0);
  });

  it("refuses a note attached to a contact in another business", async () => {
    await expect(
      db.as(s.outsider, (c) =>
        c.query("insert into notes (location_id, contact_id, body) values ($1, $2, 'x')", [
          s.locationB,
          ownersContact,
        ]),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("hides notes on contacts an assigned-data-only user cannot see", async () => {
    await db.admin.query(
      "insert into notes (location_id, contact_id, body) values ($1, $2, 'private')",
      [s.locationA, ownersContact],
    );
    const seen = await db.as(s.rep, async (c) => (await c.query("select id from notes")).rowCount);
    expect(seen).toBe(0);
  });

  it("lets only an admin change pipelines", async () => {
    await expect(
      db.as(s.rep, (c) =>
        c.query("insert into pipelines (location_id, name) values ($1, 'Mine')", [s.locationA]),
      ),
    ).rejects.toThrow(/row-level security/);
    await db.as(s.owner, (c) =>
      c.query("insert into pipelines (location_id, name) values ($1, 'Commercial')", [s.locationA]),
    );
  });

  it("stops a user making themselves an admin", async () => {
    const changed = await db.as(s.rep, async (c) =>
      (
        await c.query("update location_users set role = 'admin' where user_id = $1", [s.rep])
      ).rowCount,
    );
    expect(changed).toBe(0);
  });

  it("does not let anyone edit the event log", async () => {
    await expect(
      db.as(s.owner, (c) => c.query("delete from events")),
    ).rejects.toThrow(/permission denied/);
  });
});

describe("every table is protected", () => {
  it("has row level security switched on for every table", async () => {
    const unprotected = (
      await db.admin.query(
        `select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
         where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity`,
      )
    ).rows.map((r) => r.relname);
    expect(unprotected).toEqual([]);
  });
});
