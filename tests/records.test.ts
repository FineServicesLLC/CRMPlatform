import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

let db: TestDb;
let s: Seed;

beforeAll(async () => {
  db = await createTestDb();
  s = await seed(db);
});

afterAll(() => db.close());

const insertContact = async (fields: Record<string, unknown> = {}) => {
  const row = { location_id: s.locationA, first_name: "Dana", ...fields };
  const columns = Object.keys(row);
  const result = await db.admin.query(
    `insert into contacts (${columns.join(", ")})
     values (${columns.map((_, i) => `$${i + 1}`).join(", ")}) returning *`,
    Object.values(row),
  );
  return result.rows[0];
};

const eventTypes = async (objectId: string) =>
  (
    await db.admin.query("select type from events where object_id = $1 order by id", [objectId])
  ).rows.map((r) => r.type);

describe("contacts", () => {
  it("builds the full name from first and last name", async () => {
    expect((await insertContact({ last_name: "Reyes" })).name).toBe("Dana Reyes");
    expect((await insertContact({ first_name: null })).name).toBeNull();
  });

  it("accepts a phone number only in international format", async () => {
    expect((await insertContact({ phone: "+13125550100" })).phone).toBe("+13125550100");
    await expect(insertContact({ phone: "(312) 555-0100" })).rejects.toThrow(/contacts_phone_check/);
  });

  it("matches email addresses regardless of capital letters", async () => {
    await insertContact({ email: "Dana.Reyes@Example.com" });
    const found = await db.admin.query(
      "select 1 from contacts where email = 'dana.reyes@example.com'",
    );
    expect(found.rowCount).toBe(1);
  });

  it("re-importing the same source record updates it instead of duplicating", async () => {
    const upsert = (firstName: string) =>
      db.admin.query(
        `insert into contacts (location_id, ghl_id, first_name) values ($1, 'src-1', $2)
         on conflict (location_id, ghl_id) do update set first_name = excluded.first_name`,
        [s.locationA, firstName],
      );
    await upsert("First import");
    await upsert("Second import");
    const rows = await db.admin.query("select first_name from contacts where ghl_id = 'src-1'");
    expect(rows.rows).toEqual([{ first_name: "Second import" }]);
  });
});

describe("event log", () => {
  it("records a contact being created, changed and removed", async () => {
    const contact = await insertContact();
    await db.admin.query("update contacts set city = 'Chicago' where id = $1", [contact.id]);
    await db.admin.query("update contacts set dnd = true where id = $1", [contact.id]);
    await db.admin.query("delete from contacts where id = $1", [contact.id]);
    expect(await eventTypes(contact.id)).toEqual([
      "ContactCreate",
      "ContactUpdate",
      "ContactDndUpdate",
      "ContactDelete",
    ]);
  });

  it("keeps the removed record's details in the log", async () => {
    const contact = await insertContact({ first_name: "Keepsake" });
    await db.admin.query("delete from contacts where id = $1", [contact.id]);
    const event = await db.admin.query(
      "select payload from events where object_id = $1 and type = 'ContactDelete'",
      [contact.id],
    );
    expect(event.rows[0].payload.old.first_name).toBe("Keepsake");
  });

  it("does not log an update that changed nothing", async () => {
    const contact = await insertContact();
    await db.admin.query("update contacts set city = city where id = $1", [contact.id]);
    expect(await eventTypes(contact.id)).toEqual(["ContactCreate"]);
  });

  it("records tags being added and removed against the contact", async () => {
    const contact = await insertContact();
    const tag = (
      await db.admin.query("insert into tags (location_id, name) values ($1, 'Hot lead') returning id", [
        s.locationA,
      ])
    ).rows[0].id;
    await db.admin.query(
      "insert into contact_tags (contact_id, tag_id, location_id) values ($1, $2, $3)",
      [contact.id, tag, s.locationA],
    );
    await db.admin.query("delete from contact_tags where contact_id = $1", [contact.id]);
    const events = await db.admin.query(
      "select payload from events where object_id = $1 and type = 'ContactTagUpdate' order by id",
      [contact.id],
    );
    expect(events.rows.map((r) => [r.payload.action, r.payload.tag])).toEqual([
      ["added", "Hot lead"],
      ["removed", "Hot lead"],
    ]);
  });

  it("records who made the change", async () => {
    const id = await db.as(s.owner, async (c) =>
      (
        await c.query(
          "insert into contacts (location_id, first_name) values ($1, 'ByOwner') returning id",
          [s.locationA],
        )
      ).rows[0].id,
    );
    const event = await db.admin.query("select actor_id from events where object_id = $1", [id]);
    expect(event.rows[0].actor_id).toBe(s.owner);
  });
});

describe("opportunities", () => {
  const insertOpportunity = async (stage = s.stageNew, pipeline = s.pipeline) => {
    const contact = await insertContact();
    return (
      await db.admin.query(
        `insert into opportunities (location_id, name, contact_id, pipeline_id, pipeline_stage_id)
         values ($1, 'Garage floor', $2, $3, $4) returning *`,
        [s.locationA, contact.id, pipeline, stage],
      )
    ).rows[0];
  };

  it("starts open with a value of zero", async () => {
    const opportunity = await insertOpportunity();
    expect(opportunity.status).toBe("open");
    expect(opportunity.monetary_value).toBe("0.00");
  });

  it("logs a stage move and stamps when it happened", async () => {
    const opportunity = await insertOpportunity();
    const moved = (
      await db.admin.query(
        "update opportunities set pipeline_stage_id = $2 where id = $1 returning *",
        [opportunity.id, s.stageQuoted],
      )
    ).rows[0];
    expect(await eventTypes(opportunity.id)).toEqual(["OpportunityCreate", "OpportunityStageUpdate"]);
    expect(moved.last_stage_change_at >= opportunity.last_stage_change_at).toBe(true);
    expect(moved.last_status_change_at).toEqual(opportunity.last_status_change_at);
  });

  it("logs won, value and owner changes under their own event names", async () => {
    const opportunity = await insertOpportunity();
    await db.admin.query("update opportunities set status = 'won' where id = $1", [opportunity.id]);
    await db.admin.query("update opportunities set monetary_value = 2500 where id = $1", [
      opportunity.id,
    ]);
    await db.admin.query("update opportunities set assigned_to = $2 where id = $1", [
      opportunity.id,
      s.owner,
    ]);
    expect(await eventTypes(opportunity.id)).toEqual([
      "OpportunityCreate",
      "OpportunityStatusUpdate",
      "OpportunityMonetaryValueUpdate",
      "OpportunityAssignedToUpdate",
    ]);
  });

  it("refuses a stage that belongs to a different pipeline", async () => {
    const otherPipeline = (
      await db.admin.query(
        "insert into pipelines (location_id, name) values ($1, 'Other') returning id",
        [s.locationA],
      )
    ).rows[0].id;
    await expect(insertOpportunity(s.stageNew, otherPipeline)).rejects.toThrow(
      /does not belong to pipeline/,
    );
  });

  it("refuses a status outside open, won, lost and abandoned", async () => {
    const opportunity = await insertOpportunity();
    await expect(
      db.admin.query("update opportunities set status = 'maybe' where id = $1", [opportunity.id]),
    ).rejects.toThrow(/opportunity_status/);
  });
});
