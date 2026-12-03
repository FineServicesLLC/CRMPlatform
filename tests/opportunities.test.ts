import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createContact, deleteContact, type Actor } from "../src/lib/contacts";
import { createDb, type Db } from "../src/lib/db";
import * as opps from "../src/lib/opportunities";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

let test: TestDb;
let db: Db;
let s: Seed;
let owner: Actor;
let rep: Actor;
let outsider: Actor;
let intruder: Actor;
let ada: string;
let pipeline: string;
let stages: opps.Stage[];

beforeAll(async () => {
  test = await createTestDb();
  s = await seed(test);
  db = createDb(test.url);
  owner = { userId: s.owner, locationId: s.locationA };
  rep = { userId: s.rep, locationId: s.locationA };
  outsider = { userId: s.outsider, locationId: s.locationB };
  intruder = { userId: s.outsider, locationId: s.locationA };
  ada = await createContact(db, owner, { firstName: "Ada", lastName: "Lovelace" });
});

afterAll(async () => {
  await db.end();
  await test.close();
});

describe("pipelines", () => {
  it("lets an admin create a pipeline with its stages in order", async () => {
    pipeline = await opps.createPipeline(db, owner, " Epoxy Leads ", ["New Lead", "Contacted", " Quoted ", "", "Job Won"]);
    const created = (await opps.listPipelines(db, owner)).find((p) => p.id === pipeline)!;
    stages = created.stages;
    expect(created.name).toBe("Epoxy Leads");
    expect(stages.map((stage) => [stage.name, stage.position])).toEqual([
      ["New Lead", 0],
      ["Contacted", 1],
      ["Quoted", 2],
      ["Job Won", 3],
    ]);
  });

  it("explains a bad pipeline and refuses non-admins", async () => {
    await expect(opps.createPipeline(db, owner, "", ["A"])).rejects.toThrow(/name/);
    await expect(opps.createPipeline(db, owner, "P", [" "])).rejects.toThrow(/at least one stage/);
    await expect(opps.createPipeline(db, owner, "P", ["A", "a"])).rejects.toThrow(/same name/);
    for (const actor of [rep, intruder]) {
      await expect(opps.createPipeline(db, actor, "Sneaky", ["A"])).rejects.toThrow(/Only an admin/);
    }
    expect((await opps.listPipelines(db, owner)).map((p) => p.name)).not.toContain("Sneaky");
    expect(await opps.listPipelines(db, intruder)).toEqual([]);
  });
});

describe("opportunities", () => {
  let garage: string;
  const base = () => ({ name: "Ada | Garage", contactId: ada, pipelineId: pipeline, stageId: stages[0].id });

  it("creates an opportunity for a contact in a stage", async () => {
    garage = await opps.createOpportunity(db, owner, { ...base(), value: "$5,000.50", source: "Facebook" });
    expect(await opps.getOpportunity(db, owner, garage)).toMatchObject({
      name: "Ada | Garage",
      contactName: "Ada Lovelace",
      status: "open",
      value: 5000.5,
      source: "Facebook",
      stageId: stages[0].id,
    });
  });

  it("explains what is wrong instead of saving", async () => {
    await expect(opps.createOpportunity(db, owner, { ...base(), name: " " })).rejects.toThrow(/name/);
    await expect(opps.createOpportunity(db, owner, { ...base(), contactId: "" })).rejects.toThrow(/contact/);
    await expect(opps.createOpportunity(db, owner, { ...base(), value: "lots" })).rejects.toThrow(/amount/);
    await expect(opps.createOpportunity(db, owner, { ...base(), value: "-5" })).rejects.toThrow(/amount/);
    await expect(opps.createOpportunity(db, owner, { ...base(), status: "maybe" })).rejects.toThrow(/status/);
    await expect(opps.createOpportunity(db, owner, { ...base(), stageId: s.stageNew })).rejects.toThrow(
      /not part of that pipeline/,
    );
  });

  it("moves between stages and records when", async () => {
    const before = await test.admin.query("select last_stage_change_at from opportunities where id = $1", [garage]);
    await opps.moveOpportunity(db, owner, garage, stages[2].id);
    const after = await test.admin.query("select last_stage_change_at from opportunities where id = $1", [garage]);
    expect((await opps.getOpportunity(db, owner, garage))?.stageId).toBe(stages[2].id);
    expect(after.rows[0].last_stage_change_at.getTime()).toBeGreaterThan(before.rows[0].last_stage_change_at.getTime());
    await expect(opps.moveOpportunity(db, owner, garage, s.stageQuoted)).rejects.toThrow(/not part of that pipeline/);
    expect((await opps.getOpportunity(db, owner, garage))?.stageId).toBe(stages[2].id);
  });

  it("marks won, lost and open again, and logs each as its own event", async () => {
    await opps.setStatus(db, owner, garage, "won");
    await opps.setStatus(db, owner, garage, "lost");
    await opps.setStatus(db, owner, garage, "open");
    await expect(opps.setStatus(db, owner, garage, "nope")).rejects.toThrow(/status/);
    const events = await test.admin.query(
      "select type, count(*)::int as n from events where object_id = $1 group by type order by type",
      [garage],
    );
    expect(Object.fromEntries(events.rows.map((row) => [row.type, row.n]))).toEqual({
      OpportunityCreate: 1,
      OpportunityStageUpdate: 1,
      OpportunityStatusUpdate: 3,
    });
  });

  it("shows the board with a count and total per stage, covering every status", async () => {
    const second = await opps.createOpportunity(db, owner, { ...base(), name: "Ada | Basement", stageId: stages[2].id, value: "1000" });
    await opps.setStatus(db, owner, second, "lost");
    await opps.createOpportunity(db, owner, { ...base(), name: "Ada | Patio" });

    const board = (await opps.getBoard(db, owner, pipeline))!;
    expect(board.count).toBe(3);
    expect(board.columns.map((column) => [column.name, column.count, column.total])).toEqual([
      ["New Lead", 1, 0],
      ["Contacted", 0, 0],
      ["Quoted", 2, 6000.5],
      ["Job Won", 0, 0],
    ]);
    const searched = (await opps.getBoard(db, owner, pipeline, { search: "basem" }))!;
    expect(searched.columns.flatMap((column) => column.opportunities.map((o) => o.name))).toEqual(["Ada | Basement"]);
    expect((await opps.getBoard(db, owner, pipeline, { search: "lovelace" }))!.count).toBe(3);
  });

  it("edits the details together", async () => {
    await opps.updateOpportunity(db, owner, garage, { ...base(), name: "Ada | 2-car garage", stageId: stages[3].id, status: "won", value: "7500" });
    expect(await opps.getOpportunity(db, owner, garage)).toMatchObject({ name: "Ada | 2-car garage", status: "won", value: 7500, stageId: stages[3].id, source: null });
    expect((await opps.listForContact(db, owner, ada)).map((o) => o.name)).toContain("Ada | 2-car garage");
  });

  it("keeps another business out, even naming the right business", async () => {
    const theirContact = await createContact(db, outsider, { firstName: "Theirs" });
    for (const actor of [outsider, intruder]) {
      expect(await opps.getOpportunity(db, actor, garage)).toBeNull();
      expect(await opps.getBoard(db, actor, pipeline)).toBeNull();
      expect(await opps.listForContact(db, actor, ada)).toEqual([]);
      await expect(opps.moveOpportunity(db, actor, garage, stages[0].id)).rejects.toThrow(/not found/);
      await expect(opps.setStatus(db, actor, garage, "lost")).rejects.toThrow(/not found/);
      await expect(opps.deleteOpportunity(db, actor, garage)).rejects.toThrow(/not found/);
      await expect(opps.updateOpportunity(db, actor, garage, { ...base(), name: "Hacked" })).rejects.toThrow(/not found/);
      await expect(opps.createOpportunity(db, actor, base())).rejects.toThrow();
    }
    // Nor can anyone attach another business's contact to their own pipeline.
    await expect(opps.createOpportunity(db, owner, { ...base(), contactId: theirContact })).rejects.toThrow(/not found/);
    expect((await opps.getOpportunity(db, owner, garage))?.name).toBe("Ada | 2-car garage");
  });

  it("limits a rep with 'assigned only' to their own opportunities", async () => {
    expect((await opps.getBoard(db, rep, pipeline))!.count).toBe(0);
    await test.admin.query("update contacts set assigned_to = $1 where id = $2", [s.rep, ada]);
    await test.admin.query("update opportunities set assigned_to = $1 where id = $2", [s.rep, garage]);
    expect((await opps.getBoard(db, rep, pipeline))!.count).toBe(1);
  });

  it("deletes softly, and hides opportunities with a malformed id", async () => {
    await opps.deleteOpportunity(db, owner, garage);
    expect(await opps.getOpportunity(db, owner, garage)).toBeNull();
    expect((await opps.getBoard(db, owner, pipeline))!.count).toBe(2);
    const kept = await test.admin.query("select deleted_at from opportunities where id = $1", [garage]);
    expect(kept.rows[0].deleted_at).not.toBeNull();
    expect(await opps.getOpportunity(db, owner, "x' or 1=1 --")).toBeNull();
    expect(await opps.getBoard(db, owner, "nope")).toBeNull();
  });

  it("drops a deleted contact's opportunities from the board", async () => {
    await deleteContact(db, owner, ada);
    expect((await opps.getBoard(db, owner, pipeline))!.count).toBe(0);
  });
});
