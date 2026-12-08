import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as calendar from "../src/lib/calendar";
import * as contacts from "../src/lib/contacts";
import { createDb, type Db } from "../src/lib/db";
import * as wf from "../src/lib/workflows";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

// Far in the future on purpose: runs are enrolled at the real clock time and must already be due at NOW.
const NOW = new Date("2036-12-08T16:00:00Z");
const MINUTE = 60000;

let test: TestDb;
let db: Db;
let s: Seed;
let owner: contacts.Actor;
let rep: contacts.Actor;
let outsider: contacts.Actor;
let intruder: contacts.Actor;

beforeAll(async () => {
  test = await createTestDb();
  s = await seed(test);
  db = createDb(test.url);
  owner = { userId: s.owner, locationId: s.locationA };
  rep = { userId: s.rep, locationId: s.locationA };
  outsider = { userId: s.outsider, locationId: s.locationB };
  intruder = { userId: s.outsider, locationId: s.locationA };
});

afterAll(async () => {
  await db.end();
  await test.close();
});

const runsOf = async (workflowId: string) =>
  (await test.admin.query(
    "select contact_id, status, next_position, run_at, log, last_error from workflow_runs where workflow_id = $1 order by date_added, id",
    [workflowId],
  )).rows;
const tagsOf = async (contactId: string) => (await contacts.getContact(db, owner, contactId))?.tags ?? [];

describe("building a workflow", () => {
  let id: string;

  it("starts as a draft with a trigger and no steps", async () => {
    id = await wf.createWorkflow(db, owner, { name: " New lead follow-up ", trigger: "contact_created" });
    const made = await wf.getWorkflow(db, owner, id);
    expect(made).toMatchObject({ name: "New lead follow-up", status: "draft", trigger: "contact_created", steps: [] });
  });

  it("refuses to turn on with no steps", async () => {
    await expect(wf.setPublished(db, owner, id, true)).rejects.toThrow(/at least one step/);
  });

  it("adds steps in order and checks what each one needs", async () => {
    await wf.addStep(db, owner, id, "add_tag", { tag: " New Lead " });
    await wf.addStep(db, owner, id, "create_task", { title: "Call {{contact.first_name}}", due_days: 0 });
    await wf.addStep(db, owner, id, "wait", { amount: 2, unit: "days" });
    await wf.addStep(db, owner, id, "add_note", { body: "No answer after two days." });
    const steps = (await wf.getWorkflow(db, owner, id))!.steps;
    expect(steps.map((step) => [step.position, step.action])).toEqual([
      [0, "add_tag"],
      [1, "create_task"],
      [2, "wait"],
      [3, "add_note"],
    ]);
    expect(steps[0].config).toEqual({ tag: "new lead" });

    const bad: [string, wf.Config, RegExp][] = [
      ["wait", { amount: 0, unit: "days" }, /whole number/],
      ["wait", { amount: 2, unit: "weeks" }, /minutes, hours or days/],
      ["wait", { amount: 400, unit: "days" }, /up to a year/],
      ["add_tag", { tag: " " }, /tag/],
      ["create_task", { title: "" }, /title/],
      ["create_task", { title: "x", due_days: -1 }, /days/],
      ["add_note", { body: "" }, /note/],
      ["move_stage", { stage_id: "nope" }, /stage/],
      ["set_status", { status: "hacked" }, /status/],
      ["send_sms", { body: "" }, /text message/],
      ["send_email", { subject: "", body: "hi" }, /subject/],
      ["explode", {}, /what the step does/],
    ];
    for (const [action, config, message] of bad) {
      await expect(wf.addStep(db, owner, id, action, config)).rejects.toThrow(message);
    }
    expect((await wf.getWorkflow(db, owner, id))!.steps).toHaveLength(4);
  });

  it("moves and removes steps, keeping the numbering tidy", async () => {
    const order = async () => (await wf.getWorkflow(db, owner, id))!.steps.map((step) => step.action);
    const stepId = async (position: number) => (await wf.getWorkflow(db, owner, id))!.steps[position].id;
    await wf.moveStep(db, owner, await stepId(1), "up");
    expect(await order()).toEqual(["create_task", "add_tag", "wait", "add_note"]);
    await wf.moveStep(db, owner, await stepId(0), "up");
    await wf.moveStep(db, owner, await stepId(3), "down");
    expect(await order()).toEqual(["create_task", "add_tag", "wait", "add_note"]);
    await wf.moveStep(db, owner, await stepId(0), "down");
    await wf.addStep(db, owner, id, "remove_tag", { tag: "temp" });
    await wf.removeStep(db, owner, await stepId(4));
    expect((await wf.getWorkflow(db, owner, id))!.steps.map((step) => step.position)).toEqual([0, 1, 2, 3]);
    expect(await order()).toEqual(["add_tag", "create_task", "wait", "add_note"]);
  });

  it("checks the trigger's settings", async () => {
    await expect(wf.createWorkflow(db, owner, { name: "", trigger: "contact_created" })).rejects.toThrow(/name/);
    await expect(wf.createWorkflow(db, owner, { name: "x", trigger: "full_moon" })).rejects.toThrow(/what starts/);
    await expect(
      wf.createWorkflow(db, owner, { name: "x", trigger: "stage_changed", triggerConfig: { stage_id: s.pipeline } }),
    ).rejects.toThrow(/stage/);
    await expect(
      wf.createWorkflow(db, owner, { name: "x", trigger: "status_changed", triggerConfig: { status: "hacked" } }),
    ).rejects.toThrow(/status/);
  });

  it("lets everyone in the business look but only an admin change", async () => {
    expect((await wf.listWorkflows(db, rep)).map((entry) => entry.name)).toEqual(["New lead follow-up"]);
    await expect(wf.createWorkflow(db, rep, { name: "Mine", trigger: "contact_created" })).rejects.toThrow(/admin/);
    await expect(wf.addStep(db, rep, id, "add_tag", { tag: "x" })).rejects.toThrow(/admin/);
    await expect(wf.setPublished(db, rep, id, true)).rejects.toThrow(/admin/);
    await expect(wf.updateWorkflow(db, rep, id, { name: "Hacked", trigger: "contact_created" })).rejects.toThrow(/admin/);
    await wf.deleteWorkflow(db, rep, id);
    expect((await wf.getWorkflow(db, owner, id))?.name).toBe("New lead follow-up");
  });

  it("keeps another business out entirely", async () => {
    for (const actor of [outsider, intruder]) {
      expect(await wf.listWorkflows(db, actor)).toEqual([]);
      expect(await wf.getWorkflow(db, actor, id)).toBeNull();
      await expect(wf.addStep(db, actor, id, "add_tag", { tag: "x" })).rejects.toThrow();
      await expect(wf.setPublished(db, actor, id, true)).rejects.toThrow();
      await wf.deleteWorkflow(db, actor, id);
      const first = (await wf.getWorkflow(db, owner, id))!.steps[0].id;
      await wf.removeStep(db, actor, first);
      await wf.moveStep(db, actor, first, "down");
    }
    await expect(wf.createWorkflow(db, intruder, { name: "x", trigger: "contact_created" })).rejects.toThrow();
    expect((await wf.getWorkflow(db, owner, id))!.steps.map((step) => step.action)).toEqual([
      "add_tag",
      "create_task",
      "wait",
      "add_note",
    ]);
  });

  describe("running it", () => {
    let ada: string;

    it("does nothing while it is a draft", async () => {
      const early = await contacts.createContact(db, owner, { firstName: "Early", lastName: "Bird" });
      expect(await runsOf(id)).toEqual([]);
      expect(await wf.runDueWorkflows(db, { now: NOW })).toBe(0);
      expect(await tagsOf(early)).toEqual([]);
    });

    it("enrolls a new contact once it is on, and does the steps up to the wait", async () => {
      await wf.setPublished(db, owner, id, true);
      ada = await contacts.createContact(db, owner, { firstName: "Ada", lastName: "King" });
      expect(await runsOf(id)).toMatchObject([{ contact_id: ada, status: "waiting", next_position: 0 }]);

      expect(await wf.runDueWorkflows(db, { now: NOW })).toBe(1);
      expect(await tagsOf(ada)).toEqual(["new lead"]);
      const [task] = await contacts.listTasks(db, owner, ada);
      expect(task).toMatchObject({ title: "Call Ada", completed: false });
      expect(task.dueDate?.toISOString()).toBe(NOW.toISOString());
      expect(await contacts.listNotes(db, owner, ada)).toEqual([]);

      const [run] = await runsOf(id);
      expect(run).toMatchObject({ status: "waiting", next_position: 3 });
      expect(run.run_at.toISOString()).toBe(new Date(NOW.getTime() + 2 * 1440 * MINUTE).toISOString());
      expect(run.log.map((entry: wf.RunLogEntry) => entry.action)).toEqual(["add_tag", "create_task", "wait"]);
    });

    it("leaves it alone until the wait is over, then finishes", async () => {
      expect(await wf.runDueWorkflows(db, { now: new Date(NOW.getTime() + 1440 * MINUTE) })).toBe(0);
      expect(await contacts.listNotes(db, owner, ada)).toEqual([]);
      expect(await wf.runDueWorkflows(db, { now: new Date(NOW.getTime() + 2 * 1440 * MINUTE) })).toBe(1);
      expect((await contacts.listNotes(db, owner, ada))[0].body).toBe("No answer after two days.");
      expect(await runsOf(id)).toMatchObject([{ status: "done", next_position: 4, last_error: null }]);
      expect(await wf.runDueWorkflows(db, { now: new Date(NOW.getTime() + 9 * 1440 * MINUTE) })).toBe(0);
    });

    it("shows the run history to the business and not to anyone else", async () => {
      const [run] = await wf.listRuns(db, owner, id);
      expect(run).toMatchObject({ contactName: "Ada King", status: "done" });
      expect(run.log).toHaveLength(4);
      expect(await wf.listRuns(db, outsider, id)).toEqual([]);
      expect(await wf.listRuns(db, intruder, id)).toEqual([]);
      // The assigned-only rep cannot see Ada, so cannot see her run either.
      expect(await wf.listRuns(db, rep, id)).toEqual([]);
      expect((await wf.listWorkflows(db, owner))[0]).toMatchObject({ stepCount: 4, active: 0, finished: 1 });
    });

    it("stops contacts part-way through when it is turned off", async () => {
      const bob = await contacts.createContact(db, owner, { firstName: "Bob" });
      await wf.runDueWorkflows(db, { now: NOW });
      await wf.setPublished(db, owner, id, false);
      expect((await runsOf(id)).find((run) => run.contact_id === bob)).toMatchObject({ status: "stopped" });
      await wf.setPublished(db, owner, id, true);
      expect(await wf.runDueWorkflows(db, { now: new Date(NOW.getTime() + 30 * 1440 * MINUTE) })).toBe(0);
      expect(await contacts.listNotes(db, owner, bob)).toEqual([]);
    });

    it("lets an admin take one contact out, and nobody else", async () => {
      const cy = await contacts.createContact(db, owner, { firstName: "Cy" });
      await wf.runDueWorkflows(db, { now: NOW });
      const run = (await wf.listRuns(db, owner, id)).find((entry) => entry.contactId === cy)!;
      await wf.stopRun(db, outsider, run.id);
      await wf.stopRun(db, rep, run.id);
      expect((await wf.listRuns(db, owner, id)).find((entry) => entry.contactId === cy)?.status).toBe("waiting");
      await wf.stopRun(db, owner, run.id);
      expect((await wf.listRuns(db, owner, id)).find((entry) => entry.contactId === cy)?.status).toBe("stopped");
    });

    it("does not let a signed-in person write runs by hand", async () => {
      await expect(
        test.as(s.owner, (client) =>
          client.query("insert into workflow_runs (location_id, workflow_id, contact_id) values ($1, $2, $3)", [
            s.locationA,
            id,
            ada,
          ]),
        ),
      ).rejects.toThrow(/permission denied/);
      await expect(
        test.as(s.owner, (client) => client.query("update workflow_runs set log = '[]' where workflow_id = $1", [id])),
      ).rejects.toThrow(/permission denied/);
    });
  });
});

describe("triggers", () => {
  it("starts only the workflows whose trigger and setting match", async () => {
    const make = async (name: string, trigger: string, triggerConfig: wf.Config = {}) => {
      const id = await wf.createWorkflow(db, owner, { name, trigger, triggerConfig });
      await wf.addStep(db, owner, id, "add_note", { body: name });
      await wf.setPublished(db, owner, id, true);
      return id;
    };
    const anyTag = await make("any tag", "tag_added");
    const vip = await make("vip tag", "tag_added", { tag: "VIP" });
    const quoted = await make("quoted", "stage_changed", { stage_id: s.stageQuoted });
    const won = await make("won", "status_changed", { status: "won" });
    const created = await make("opp made", "opportunity_created");
    const booked = await make("booked", "appointment_booked");
    const noShow = await make("no-show", "appointment_status", { status: "noshow" });
    const taskDone = await make("task done", "task_completed");
    const count = async (id: string) => (await runsOf(id)).length;

    const dee = await contacts.createContact(db, owner, { firstName: "Dee" });
    await contacts.addTag(db, owner, dee, "garage");
    expect([await count(anyTag), await count(vip)]).toEqual([1, 0]);
    await contacts.addTag(db, owner, dee, "vip");
    // Dee is already in "any tag", and a contact goes through once.
    expect([await count(anyTag), await count(vip)]).toEqual([1, 1]);
    await contacts.removeTag(db, owner, dee, "vip");
    expect(await count(vip)).toBe(1);

    const opportunity = (
      await test.admin.query(
        `insert into opportunities (location_id, name, contact_id, pipeline_id, pipeline_stage_id)
         values ($1, 'Garage', $2, $3, $4) returning id`,
        [s.locationA, dee, s.pipeline, s.stageNew],
      )
    ).rows[0].id;
    expect([await count(created), await count(quoted), await count(won)]).toEqual([1, 0, 0]);
    await test.admin.query("update opportunities set pipeline_stage_id = $2 where id = $1", [opportunity, s.stageQuoted]);
    expect([await count(quoted), await count(won)]).toEqual([1, 0]);
    await test.admin.query("update opportunities set status = 'lost' where id = $1", [opportunity]);
    expect(await count(won)).toBe(0);
    await test.admin.query("update opportunities set status = 'won' where id = $1", [opportunity]);
    expect(await count(won)).toBe(1);

    const visit = await calendar.createAppointment(db, owner, { contactId: dee, start: "2026-12-10T09:00" }, "America/Chicago");
    expect([await count(booked), await count(noShow)]).toEqual([1, 0]);
    await calendar.setAppointmentStatus(db, owner, visit, "showed");
    expect(await count(noShow)).toBe(0);
    await calendar.setAppointmentStatus(db, owner, visit, "noshow");
    expect(await count(noShow)).toBe(1);

    await contacts.addTask(db, owner, dee, { title: "Call" });
    const [task] = await contacts.listTasks(db, owner, dee);
    expect(await count(taskDone)).toBe(0);
    await contacts.setTaskCompleted(db, owner, task.id, true);
    expect(await count(taskDone)).toBe(1);

    // Another business's contacts never start this business's workflows.
    const theirs = await contacts.createContact(db, outsider, { firstName: "Zed" });
    await contacts.addTag(db, outsider, theirs, "vip");
    expect([await count(anyTag), await count(vip)]).toEqual([1, 1]);
  });

  it("goes through again only when the workflow allows it", async () => {
    const id = await wf.createWorkflow(db, owner, { name: "again", trigger: "tag_added", triggerConfig: { tag: "hot" } });
    await wf.addStep(db, owner, id, "remove_tag", { tag: "hot" });
    await wf.addStep(db, owner, id, "add_note", { body: "Marked hot" });
    await wf.updateWorkflow(db, owner, id, { name: "again", trigger: "tag_added", triggerConfig: { tag: "hot" }, allowReentry: true });
    await wf.setPublished(db, owner, id, true);
    const eve = await contacts.createContact(db, owner, { firstName: "Eve" });

    await contacts.addTag(db, owner, eve, "hot");
    await wf.runDueWorkflows(db, { now: NOW });
    expect(await tagsOf(eve)).not.toContain("hot");
    await contacts.addTag(db, owner, eve, "hot");
    await wf.runDueWorkflows(db, { now: NOW });
    expect((await runsOf(id)).map((run) => run.status)).toEqual(["done", "done"]);
    expect((await contacts.listNotes(db, owner, eve)).filter((note) => note.body === "Marked hot")).toHaveLength(2);
  });

  it("cannot loop on itself: a workflow that adds its own trigger tag runs once per time", async () => {
    const id = await wf.createWorkflow(db, owner, { name: "loop", trigger: "tag_added", triggerConfig: { tag: "loop" } });
    await wf.addStep(db, owner, id, "remove_tag", { tag: "loop" });
    await wf.addStep(db, owner, id, "add_tag", { tag: "loop" });
    await wf.updateWorkflow(db, owner, id, { name: "loop", trigger: "tag_added", triggerConfig: { tag: "loop" }, allowReentry: true });
    await wf.setPublished(db, owner, id, true);
    const fay = await contacts.createContact(db, owner, { firstName: "Fay" });
    await contacts.addTag(db, owner, fay, "loop");
    expect(await wf.runDueWorkflows(db, { now: NOW, limit: 10 })).toBeLessThan(10);
    expect(await runsOf(id)).toHaveLength(1);
  });
});

describe("steps", () => {
  it("moves and marks the opportunity, and says so when there is none", async () => {
    const id = await wf.createWorkflow(db, owner, { name: "booked", trigger: "appointment_booked" });
    await wf.addStep(db, owner, id, "move_stage", { stage_id: s.stageQuoted });
    await wf.addStep(db, owner, id, "set_status", { status: "won" });
    await wf.addStep(db, owner, id, "send_sms", { body: "Hi {{contact.first_name}}, see you then." });
    await wf.addStep(db, owner, id, "send_email", { subject: "Booked", body: "See you then." });
    await wf.setPublished(db, owner, id, true);

    const gus = await contacts.createContact(db, owner, { firstName: "Gus" });
    const hal = await contacts.createContact(db, owner, { firstName: "Hal" });
    const opportunity = (
      await test.admin.query(
        `insert into opportunities (location_id, name, contact_id, pipeline_id, pipeline_stage_id)
         values ($1, 'Garage', $2, $3, $4) returning id`,
        [s.locationA, gus, s.pipeline, s.stageNew],
      )
    ).rows[0].id;
    await calendar.createAppointment(db, owner, { contactId: gus, start: "2026-12-10T09:00" }, "America/Chicago");
    await calendar.createAppointment(db, owner, { contactId: hal, start: "2026-12-10T11:00" }, "America/Chicago");
    await wf.runDueWorkflows(db, { now: NOW });

    const after = (await test.admin.query("select pipeline_stage_id, status from opportunities where id = $1", [opportunity])).rows[0];
    expect(after).toEqual({ pipeline_stage_id: s.stageQuoted, status: "won" });
    const results = Object.fromEntries(
      (await runsOf(id)).map((run) => [run.contact_id, run.log.map((entry: wf.RunLogEntry) => entry.result)]),
    );
    expect(results[gus]).toEqual([
      'Moved the opportunity to "Quoted"',
      "Marked the opportunity won",
      "Not sent: texting is not connected yet",
      "Not sent: email sending is not connected yet",
    ]);
    expect(results[hal][0]).toMatch(/no open opportunity/);
    expect((await runsOf(id)).every((run) => run.status === "done")).toBe(true);
  });

  it("marks a run failed when a step breaks, keeps the steps before it, and carries on with other runs", async () => {
    const id = await wf.createWorkflow(db, owner, { name: "breaks", trigger: "tag_added", triggerConfig: { tag: "break" } });
    await wf.addStep(db, owner, id, "add_note", { body: "First" });
    await wf.addStep(db, owner, id, "set_status", { status: "open" });
    await wf.setPublished(db, owner, id, true);
    // Damaged on purpose, the way a bad manual edit would: a status the database refuses.
    await test.admin.query(
      `update workflow_steps set config = '{"status": "nonsense"}' where workflow_id = $1 and action_type = 'set_status'`,
      [id],
    );
    const ian = await contacts.createContact(db, owner, { firstName: "Ian" });
    await test.admin.query(
      `insert into opportunities (location_id, name, contact_id, pipeline_id, pipeline_stage_id) values ($1, 'x', $2, $3, $4)`,
      [s.locationA, ian, s.pipeline, s.stageNew],
    );
    const jo = await contacts.createContact(db, owner, { firstName: "Jo" });
    await contacts.addTag(db, owner, ian, "break");
    await contacts.addTag(db, owner, jo, "break");
    await wf.runDueWorkflows(db, { now: NOW });

    const byContact = Object.fromEntries((await runsOf(id)).map((run) => [run.contact_id, run]));
    expect(byContact[ian]).toMatchObject({ status: "failed", next_position: 1 });
    expect(byContact[ian].last_error).toBeTruthy();
    expect((await contacts.listNotes(db, owner, ian)).map((note) => note.body)).toContain("First");
    // Jo has no opportunity, so the broken step is skipped and the run finishes.
    expect(byContact[jo]).toMatchObject({ status: "done" });
  });

  it("fills in the contact's details and leaves unknown blanks empty", () => {
    const contact = { first_name: "Ada", last_name: "King", name: "Ada King", phone: "+13125550100" };
    expect(wf.fillBlanks("Hi {{contact.first_name}}, call {{ contact.phone }}", contact)).toBe("Hi Ada, call +13125550100");
    expect(wf.fillBlanks("Hi {{contact.nickname}}!", contact)).toBe("Hi !");
    expect(wf.fillBlanks("{{contact.first_name}}", {})).toBe("");
  });

  it("describes triggers and steps in plain words", () => {
    expect(wf.describeStep("wait", { amount: 1, unit: "days" })).toBe("Wait 1 day");
    expect(wf.describeStep("wait", { amount: 15, unit: "minutes" })).toBe("Wait 15 minutes");
    expect(wf.describeStep("create_task", { title: "Call", due_days: 0 })).toBe('Create the task "Call", due the same day');
    expect(wf.describeStep("move_stage", { stage_id: "a" }, { a: "Sales: Quoted" })).toBe('Move the opportunity to "Sales: Quoted"');
    expect(wf.describeTrigger("tag_added", { tag: "vip" })).toBe('The tag "vip" is added to a contact');
    expect(wf.describeTrigger("contact_created", {})).toBe("A contact is created");
  });
});
