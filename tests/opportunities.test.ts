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

describe("changing pipelines and stages", () => {
  let board: string;
  let names: () => Promise<string[]>;

  beforeAll(async () => {
    board = await opps.createPipeline(db, owner, "Work", ["Lead", "Visit", "Quote", "Won"]);
    names = async () => (await opps.listPipelines(db, owner)).find((p) => p.id === board)!.stages.map((s) => s.name);
  });

  const stageId = async (name: string) =>
    (await opps.listPipelines(db, owner)).find((p) => p.id === board)!.stages.find((s) => s.name === name)!.id;

  it("renames a pipeline and its stages", async () => {
    await opps.renamePipeline(db, owner, board, "  Roofing jobs ");
    await opps.renameStage(db, owner, await stageId("Visit"), "Site visit");
    const found = (await opps.listPipelines(db, owner)).find((p) => p.id === board)!;
    expect(found.name).toBe("Roofing jobs");
    expect(await names()).toEqual(["Lead", "Site visit", "Quote", "Won"]);
    await expect(opps.renameStage(db, owner, await stageId("Lead"), "quote")).rejects.toThrow(/already has a stage/);
    await expect(opps.renamePipeline(db, owner, board, " ")).rejects.toThrow(/name/);
  });

  it("adds stages at the end and reorders them", async () => {
    await opps.addStage(db, owner, board, "Paid");
    expect(await names()).toEqual(["Lead", "Site visit", "Quote", "Won", "Paid"]);
    await opps.moveStage(db, owner, await stageId("Paid"), -1);
    expect(await names()).toEqual(["Lead", "Site visit", "Quote", "Paid", "Won"]);
    await opps.moveStage(db, owner, await stageId("Lead"), 1);
    expect(await names()).toEqual(["Site visit", "Lead", "Quote", "Paid", "Won"]);
    // Past either end nothing moves.
    await opps.moveStage(db, owner, await stageId("Site visit"), -1);
    await opps.moveStage(db, owner, await stageId("Won"), 1);
    const stages = (await opps.listPipelines(db, owner)).find((p) => p.id === board)!.stages;
    expect(stages.map((s) => [s.name, s.position])).toEqual([
      ["Site visit", 0],
      ["Lead", 1],
      ["Quote", 2],
      ["Paid", 3],
      ["Won", 4],
    ]);
  });

  it("deletes an empty stage but not one with opportunities on the board", async () => {
    const grace = await createContact(db, owner, { firstName: "Grace", lastName: "Hopper" });
    const quote = await stageId("Quote");
    const opp = await opps.createOpportunity(db, owner, { name: "Grace roof", contactId: grace, pipelineId: board, stageId: quote });
    await expect(opps.deleteStage(db, owner, quote)).rejects.toThrow(/still has 1 opportunity/);
    await expect(opps.deletePipeline(db, owner, board)).rejects.toThrow(/still has 1 opportunity/);

    await opps.deleteStage(db, owner, await stageId("Paid"));
    expect(await names()).toEqual(["Site visit", "Lead", "Quote", "Won"]);
    const positions = (await opps.listPipelines(db, owner)).find((p) => p.id === board)!.stages.map((s) => s.position);
    expect(positions).toEqual([0, 1, 2, 3]);

    // Once the opportunity is deleted from the board, the stage can go.
    await opps.deleteOpportunity(db, owner, opp);
    await opps.deleteStage(db, owner, quote);
    expect(await names()).toEqual(["Site visit", "Lead", "Won"]);
  });

  it("keeps at least one stage, and deletes an empty pipeline", async () => {
    await opps.deleteStage(db, owner, await stageId("Site visit"));
    await opps.deleteStage(db, owner, await stageId("Lead"));
    await expect(opps.deleteStage(db, owner, await stageId("Won"))).rejects.toThrow(/at least one stage/);
    await opps.deletePipeline(db, owner, board);
    expect((await opps.listPipelines(db, owner)).map((p) => p.id)).not.toContain(board);
  });

  it("refuses team members and other businesses", async () => {
    const other = await opps.createPipeline(db, owner, "Other", ["A", "B"]);
    const stage = (await opps.listPipelines(db, owner)).find((p) => p.id === other)!.stages[0].id;
    for (const actor of [rep, intruder]) {
      await expect(opps.renamePipeline(db, actor, other, "Mine")).rejects.toThrow(/Only an admin/);
      await expect(opps.deletePipeline(db, actor, other)).rejects.toThrow(/Only an admin/);
      await expect(opps.addStage(db, actor, other, "C")).rejects.toThrow(/Only an admin/);
      await expect(opps.renameStage(db, actor, stage, "Z")).rejects.toThrow(/Only an admin/);
      await expect(opps.moveStage(db, actor, stage, 1)).rejects.toThrow(/Only an admin/);
      await expect(opps.deleteStage(db, actor, stage)).rejects.toThrow(/Only an admin/);
    }
    // An admin of another business cannot reach this one's pipeline either.
    await expect(opps.renamePipeline(db, outsider, other, "Mine")).rejects.toThrow(/not found/);
    await expect(opps.deleteStage(db, outsider, stage)).rejects.toThrow(/not found/);
    const after = (await opps.listPipelines(db, owner)).find((p) => p.id === other)!;
    expect(after.name).toBe("Other");
    expect(after.stages.map((s) => s.name)).toEqual(["A", "B"]);
  });
});
