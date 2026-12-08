import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as contacts from "../src/lib/contacts";
import { createDb, type Db } from "../src/lib/db";
import * as forms from "../src/lib/forms";
import { createWorkflow, addStep, setPublished, runDueWorkflows } from "../src/lib/workflows";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

// Far in the future on purpose: runs are enrolled at the real clock time and must already be due at NOW.
const NOW = new Date("2036-12-08T16:00:00Z");
const from = (sender: string, minutes = 0) => ({ sender, salt: "test-salt", now: new Date(NOW.getTime() + minutes * 60000) });

let test: TestDb;
let db: Db;
let s: Seed;
let owner: contacts.Actor;
let rep: contacts.Actor;
let outsider: contacts.Actor;
let intruder: contacts.Actor;
let id: string;
let slug: string;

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

describe("building a form", () => {
  it("starts with a hard-to-guess link and no extra questions", async () => {
    id = await forms.createForm(db, owner, " Garage floor quote ");
    const form = (await forms.getForm(db, owner, id))!;
    slug = form.slug;
    expect(form).toMatchObject({ name: "Garage floor quote", headline: "Garage floor quote", questions: [], isActive: true });
    expect(slug).toMatch(/^[a-z0-9]{16}$/);
    const second = await forms.createForm(db, owner, "Another");
    expect((await forms.getForm(db, owner, second))!.slug).not.toBe(slug);
    await forms.deleteForm(db, owner, second);
  });

  it("adds and removes questions, checking each one", async () => {
    await forms.addQuestion(db, owner, id, { label: "What room is it?", type: "select", options: "Garage, Basement,Garage,  Patio ", required: true });
    await forms.addQuestion(db, owner, id, { label: "About how many square feet?", type: "text" });
    await forms.addQuestion(db, owner, id, { label: "Anything else?", type: "textarea" });
    const { questions } = (await forms.getForm(db, owner, id))!;
    expect(questions.map((question) => [question.label, question.type, question.required])).toEqual([
      ["What room is it?", "select", true],
      ["About how many square feet?", "text", false],
      ["Anything else?", "textarea", false],
    ]);
    expect(questions[0].options).toEqual(["Garage", "Basement", "Patio"]);
    await expect(forms.addQuestion(db, owner, id, { label: "", type: "text" })).rejects.toThrow(/question/);
    await expect(forms.addQuestion(db, owner, id, { label: "x", type: "file" })).rejects.toThrow(/kind of answer/);
    await expect(forms.addQuestion(db, owner, id, { label: "x", type: "select", options: "one" })).rejects.toThrow(/two choices/);
    await forms.removeQuestion(db, owner, id, questions[2].key);
    expect((await forms.getForm(db, owner, id))!.questions).toHaveLength(2);
  });

  it("saves its wording, tag and stage, and refuses another business's stage", async () => {
    await forms.updateForm(db, owner, id, {
      name: "Garage floor quote",
      headline: "Get a free floor quote",
      intro: "Takes one minute.",
      tag: " Website Lead ",
      stageId: s.stageNew,
      thanks: "Got it. Mark will call you.",
    });
    expect(await forms.getForm(db, owner, id)).toMatchObject({
      headline: "Get a free floor quote",
      tag: "website lead",
      stageId: s.stageNew,
      submitLabel: "Get my free quote",
      thanks: "Got it. Mark will call you.",
    });
    await expect(forms.updateForm(db, owner, id, { name: "" })).rejects.toThrow(/name/);
    await expect(forms.updateForm(db, owner, id, { name: "x", stageId: s.pipeline })).rejects.toThrow(/stage/);
  });

  it("lets everyone in the business look but only an admin change, and keeps other businesses out", async () => {
    expect((await forms.listForms(db, rep)).map((form) => form.name)).toEqual(["Garage floor quote"]);
    await expect(forms.createForm(db, rep, "Mine")).rejects.toThrow(/admin/);
    await expect(forms.updateForm(db, rep, id, { name: "Hacked" })).rejects.toThrow(/admin/);
    await expect(forms.addQuestion(db, rep, id, { label: "x", type: "text" })).rejects.toThrow(/admin/);
    await forms.deleteForm(db, rep, id);
    for (const actor of [outsider, intruder]) {
      expect(await forms.listForms(db, actor)).toEqual([]);
      expect(await forms.getForm(db, actor, id)).toBeNull();
      expect(await forms.listSubmissions(db, actor, id)).toEqual([]);
      await expect(forms.updateForm(db, actor, id, { name: "Hacked" })).rejects.toThrow();
      await expect(forms.addQuestion(db, actor, id, { label: "x", type: "text" })).rejects.toThrow();
      await forms.deleteForm(db, actor, id);
    }
    await expect(forms.createForm(db, intruder, "x")).rejects.toThrow();
    expect((await forms.getForm(db, owner, id))?.name).toBe("Garage floor quote");
  });
});

describe("what the public sees", () => {
  it("shows the questions and the business name, and nothing private", async () => {
    const shown = (await forms.getPublicForm(db, slug))!;
    expect(shown).toMatchObject({ headline: "Get a free floor quote", businessName: "Location A" });
    expect(Object.keys(shown).sort()).toEqual(["businessName", "headline", "intro", "questions", "slug", "submitLabel", "thanks"]);
  });

  it("shows nothing for a wrong link or a form that is switched off", async () => {
    expect(await forms.getPublicForm(db, "nope")).toBeNull();
    expect(await forms.getPublicForm(db, "abcdefgh12345678")).toBeNull();
    expect(await forms.getPublicForm(db, "'; drop table forms; --")).toBeNull();
  });
});

describe("filling it in", () => {
  const good = { firstName: "Ada", lastName: "King", phone: "(312) 555-0100", email: "Ada@Example.test" };
  const room = async () => (await forms.getForm(db, owner, id))!.questions[0].key;
  const size = async () => (await forms.getForm(db, owner, id))!.questions[1].key;

  it("refuses answers that cannot be used, and keeps nothing from them", async () => {
    const key = await room();
    const tries: [Record<string, string>, RegExp][] = [
      [{ ...good, firstName: " " }, /name/],
      [{ firstName: "Ada", [key]: "Garage" }, /phone number or an email/],
      [{ ...good, email: "not-an-email", [key]: "Garage" }, /email/],
      [{ ...good, phone: "555-0100", [key]: "Garage" }, /phone number/],
      [{ ...good }, /What room is it/],
      [{ ...good, [key]: "Kitchen" }, /pick one/],
    ];
    for (const [values, message] of tries) {
      const answer = await forms.submitForm(db, slug, values, from("1.1.1.1"));
      expect(answer).toMatchObject({ ok: false });
      expect((answer as { error: string }).error).toMatch(message);
    }
    expect(await forms.submitForm(db, "abcdefgh12345678", { ...good, [key]: "Garage" }, from("1.1.1.1"))).toMatchObject({ ok: false });
    expect(await forms.listSubmissions(db, owner, id)).toEqual([]);
    expect((await contacts.listContacts(db, owner)).total).toBe(0);
  });

  it("makes a contact with the answers, tag and opportunity", async () => {
    const answer = await forms.submitForm(
      db,
      slug,
      { ...good, [await room()]: "Garage", [await size()]: "  450 ", textOk: "on", extra: "ignored" },
      from("1.1.1.1"),
    );
    expect(answer).toEqual({ ok: true, thanks: "Got it. Mark will call you." });

    const { rows } = await contacts.listContacts(db, owner);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: "Ada King", email: "ada@example.test", phone: "+13125550100", tags: ["website lead"] });
    const full = await contacts.getContact(db, owner, rows[0].id);
    expect(full).toMatchObject({ source: "Form: Garage floor quote", type: "lead" });
    const [note] = await contacts.listNotes(db, owner, rows[0].id);
    expect(note.body).toBe(
      'Filled in "Garage floor quote".\nWhat room is it?: Garage\nAbout how many square feet?: 450\nOK to text: Yes',
    );
    const opportunities = await test.admin.query("select name, pipeline_stage_id, status, source from opportunities where contact_id = $1", [rows[0].id]);
    expect(opportunities.rows).toEqual([{ name: "Ada King", pipeline_stage_id: s.stageNew, status: "open", source: "Form: Garage floor quote" }]);

    const [submission] = await forms.listSubmissions(db, owner, id);
    expect(submission).toMatchObject({ contactName: "Ada King" });
    expect(submission.answers).toMatchObject({ Name: "Ada King", Phone: "+13125550100", "What room is it?": "Garage" });
    expect(JSON.stringify(submission.answers)).not.toContain("ignored");
    expect((await forms.listForms(db, owner))[0]).toMatchObject({ submissions: 1 });
  });

  it("tops up the same person instead of making a second contact", async () => {
    await forms.submitForm(db, slug, { firstName: "Adeline", phone: "312-555-0100", [await room()]: "Basement" }, from("2.2.2.2"));
    const { rows } = await contacts.listContacts(db, owner);
    expect(rows).toHaveLength(1);
    expect(rows[0].name).toBe("Ada King");
    expect(await contacts.listNotes(db, owner, rows[0].id)).toHaveLength(2);
    expect((await test.admin.query("select count(*)::int as n from opportunities where contact_id = $1", [rows[0].id])).rows[0].n).toBe(1);
  });

  it("quietly drops a robot that fills the hidden box", async () => {
    const answer = await forms.submitForm(db, slug, { firstName: "Bot", phone: "3125550111", website: "http://spam", [await room()]: "Garage" }, from("3.3.3.3"));
    expect(answer.ok).toBe(true);
    expect((await contacts.listContacts(db, owner)).total).toBe(1);
    expect(await forms.listSubmissions(db, owner, id)).toHaveLength(2);
  });

  it("slows down a flood from one sender without blocking everyone else", async () => {
    const key = await room();
    const send = (sender: string, n: number, minutes = 0) =>
      forms.submitForm(db, slug, { firstName: `F${n}`, phone: `31255502${String(n).padStart(2, "0")}`, [key]: "Garage" }, from(sender, minutes));
    for (let n = 0; n < 5; n += 1) expect((await send("9.9.9.9", n)).ok).toBe(true);
    const sixth = await send("9.9.9.9", 6);
    expect(sixth).toMatchObject({ ok: false });
    expect((sixth as { error: string }).error).toMatch(/Too many/);
    expect((await send("8.8.8.8", 7)).ok).toBe(true);
    expect((await send("9.9.9.9", 8, 11)).ok).toBe(true);
    // The sender's address itself is never stored.
    const stored = await test.admin.query("select sender_hash from form_submissions");
    expect(stored.rows.every((row) => /^[0-9a-f]{32}$/.test(row.sender_hash) && !row.sender_hash.includes("9.9.9.9"))).toBe(true);
  });

  it("stops taking answers when it is switched off", async () => {
    await forms.updateForm(db, owner, id, { name: "Garage floor quote", isActive: false });
    expect(await forms.getPublicForm(db, slug)).toBeNull();
    expect(await forms.submitForm(db, slug, { ...good, [await room()]: "Garage" }, from("4.4.4.4"))).toMatchObject({ ok: false });
    await forms.updateForm(db, owner, id, { name: "Garage floor quote", tag: "website lead", stageId: s.stageNew });
  });

  it("starts workflows for the new contact", async () => {
    const workflow = await createWorkflow(db, owner, { name: "Form follow-up", trigger: "tag_added", triggerConfig: { tag: "website lead" } });
    await addStep(db, owner, workflow, "create_task", { title: "Call {{contact.first_name}} about the form", due_days: 0 });
    await setPublished(db, owner, workflow, true);
    await forms.submitForm(db, slug, { firstName: "Zoe", email: "zoe@example.test", [await room()]: "Patio" }, from("5.5.5.5", 120));
    await runDueWorkflows(db, { now: new Date(NOW.getTime() + 121 * 60000) });
    const zoe = (await contacts.listContacts(db, owner, { search: "Zoe" })).rows[0];
    expect((await contacts.listTasks(db, owner, zoe.id)).map((task) => task.title)).toEqual(["Call Zoe about the form"]);
  });

  it("cannot be written to by a signed-in person directly", async () => {
    await expect(
      test.as(s.owner, (client) =>
        client.query("insert into form_submissions (location_id, form_id, answers) values ($1, $2, '{}')", [s.locationA, id]),
      ),
    ).rejects.toThrow(/permission denied/);
  });
});
