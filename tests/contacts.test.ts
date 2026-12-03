import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "../src/lib/db";
import * as contacts from "../src/lib/contacts";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

let test: TestDb;
let db: Db;
let s: Seed;
let owner: contacts.Actor;
let rep: contacts.Actor;
let outsider: contacts.Actor;
/** The outsider pretending to work in location A. */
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

describe("phone numbers", () => {
  it("stores what people type in one standard form", () => {
    expect(contacts.normalizePhone("(312) 555-0100")).toBe("+13125550100");
    expect(contacts.normalizePhone("312.555.0100")).toBe("+13125550100");
    expect(contacts.normalizePhone("1 312 555 0100")).toBe("+13125550100");
    expect(contacts.normalizePhone("+44 20 7946 0958")).toBe("+442079460958");
  });

  it("refuses things that are not phone numbers", () => {
    for (const bad of ["555-0100", "12345", "phone", "", "+0123456789", "012 555 0100 99"]) {
      expect(contacts.normalizePhone(bad)).toBeNull();
    }
  });

  it("shows US numbers the familiar way", () => {
    expect(contacts.formatPhone("+13125550100")).toBe("(312) 555-0100");
    expect(contacts.formatPhone("+442079460958")).toBe("+442079460958");
    expect(contacts.formatPhone(null)).toBe("");
  });
});

describe("contacts", () => {
  let ada: string;

  it("creates a contact, tidying the email and phone", async () => {
    ada = await contacts.createContact(db, owner, {
      firstName: " Ada ",
      lastName: "Lovelace",
      email: "Ada@Example.test",
      phone: "(312) 555-0100",
      companyName: "Analytical Engines",
    });
    const saved = await contacts.getContact(db, owner, ada);
    expect(saved).toMatchObject({
      name: "Ada Lovelace",
      firstName: "Ada",
      email: "ada@example.test",
      phone: "+13125550100",
      companyName: "Analytical Engines",
      type: "lead",
      dnd: false,
      tags: [],
    });
  });

  it("explains what is wrong instead of saving bad details", async () => {
    await expect(contacts.createContact(db, owner, {})).rejects.toThrow(/at least a name/);
    await expect(contacts.createContact(db, owner, { firstName: "X", email: "nope" })).rejects.toThrow(/email/);
    await expect(contacts.createContact(db, owner, { firstName: "X", phone: "555" })).rejects.toThrow(/phone/);
    await expect(
      contacts.createContact(db, owner, { firstName: "X", dateOfBirth: "13/40/1990" }),
    ).rejects.toThrow(/date of birth/);
  });

  it("refuses a second contact with the same email or phone in the same business", async () => {
    await expect(
      contacts.createContact(db, owner, { firstName: "Copy", email: "ADA@example.test" }),
    ).rejects.toThrow(/email already exists/);
    await expect(
      contacts.createContact(db, owner, { firstName: "Copy", phone: "312-555-0100" }),
    ).rejects.toThrow(/phone number already exists/);
  });

  it("lets another business have a contact with the same email", async () => {
    const theirs = await contacts.createContact(db, outsider, { firstName: "Ada", email: "ada@example.test" });
    expect(await contacts.getContact(db, outsider, theirs)).not.toBeNull();
  });

  it("updates a contact without tripping over its own email", async () => {
    await contacts.updateContact(db, owner, ada, {
      firstName: "Ada",
      lastName: "King",
      email: "ada@example.test",
      phone: "312 555 0100",
      city: "Chicago",
    });
    const saved = await contacts.getContact(db, owner, ada);
    expect(saved).toMatchObject({ name: "Ada King", city: "Chicago", companyName: null });
  });

  it("finds contacts by name, email, company, tag and phone as people type it", async () => {
    await contacts.createContact(db, owner, { firstName: "Grace", lastName: "Hopper", phone: "7735550199" });
    await contacts.addTag(db, owner, ada, "VIP");
    const names = async (search: string) =>
      (await contacts.listContacts(db, owner, { search })).rows.map((row) => row.name);

    expect(await names("")).toEqual(["Grace Hopper", "Ada King"]);
    expect(await names("king")).toEqual(["Ada King"]);
    expect(await names("ADA@EX")).toEqual(["Ada King"]);
    expect(await names("(773) 555")).toEqual(["Grace Hopper"]);
    expect(await names("vip")).toEqual(["Ada King"]);
    expect(await names("100%")).toEqual([]);
    expect(await names("_")).toEqual([]);
  });

  it("pages through a long list and reports the true total", async () => {
    for (let i = 0; i < 24; i++) {
      await contacts.createContact(db, outsider, { firstName: `Bulk${String(i).padStart(2, "0")}` });
    }
    const first = await contacts.listContacts(db, outsider, { search: "bulk", pageSize: 20 });
    const second = await contacts.listContacts(db, outsider, { search: "bulk", pageSize: 20, page: 2 });
    expect([first.total, first.rows.length, second.rows.length]).toEqual([24, 20, 4]);
    const seen = new Set([...first.rows, ...second.rows].map((row) => row.id));
    expect(seen.size).toBe(24);
    // A page size that is not offered falls back to the default.
    expect((await contacts.listContacts(db, outsider, { pageSize: 100000 })).pageSize).toBe(20);
  });

  it("adds and removes tags, once each, in lower case", async () => {
    await contacts.addTag(db, owner, ada, "vip");
    await contacts.addTag(db, owner, ada, " Garage ");
    expect((await contacts.getContact(db, owner, ada))?.tags).toEqual(["garage", "vip"]);
    await contacts.removeTag(db, owner, ada, "VIP");
    expect((await contacts.getContact(db, owner, ada))?.tags).toEqual(["garage"]);
    await expect(contacts.addTag(db, owner, ada, "  ")).rejects.toThrow(/tag first/);
  });

  it("keeps notes and tasks with the contact", async () => {
    await contacts.addNote(db, owner, ada, "Wants a quote for the garage.");
    await contacts.addTask(db, owner, ada, { title: "Call back", dueDate: "2027-01-05T15:00" });
    const [note] = await contacts.listNotes(db, owner, ada);
    const [task] = await contacts.listTasks(db, owner, ada);
    expect(note.body).toBe("Wants a quote for the garage.");
    expect(task).toMatchObject({ title: "Call back", completed: false });

    await contacts.setTaskCompleted(db, owner, task.id, true);
    expect((await contacts.listTasks(db, owner, ada))[0].completed).toBe(true);
    await expect(contacts.addNote(db, owner, ada, " ")).rejects.toThrow(/note first/);
    await expect(contacts.addTask(db, owner, ada, { title: "" })).rejects.toThrow(/title/);
  });

  it("switches do not disturb on and off", async () => {
    await contacts.setDnd(db, owner, ada, true);
    expect((await contacts.getContact(db, owner, ada))?.dnd).toBe(true);
    await contacts.setDnd(db, owner, ada, false);
  });

  it("shows the contact's history in order, with who did it", async () => {
    const history = await contacts.listActivity(db, owner, ada);
    const labels = history.map((entry) => entry.label);
    expect(labels.at(-1)).toBe("Contact created");
    for (const expected of ["Details changed", "Tags changed", "Note added", "Task added", "Task completed", "Do not disturb changed"]) {
      expect(labels).toContain(expected);
    }
    expect(history.every((entry) => entry.by !== undefined)).toBe(true);
    expect(history.find((entry) => entry.label === "Task added")?.detail).toBe("Call back");
  });

  describe("someone from another business", () => {
    it("cannot see, change, tag, note or delete the contact, even naming the right business", async () => {
      for (const actor of [outsider, intruder]) {
        expect(await contacts.getContact(db, actor, ada)).toBeNull();
        await expect(contacts.updateContact(db, actor, ada, { firstName: "Hacked" })).rejects.toThrow(/not found/);
        await expect(contacts.addTag(db, actor, ada, "hacked")).rejects.toThrow();
        await expect(contacts.addNote(db, actor, ada, "hacked")).rejects.toThrow();
        await expect(contacts.addTask(db, actor, ada, { title: "hacked" })).rejects.toThrow();
        await expect(contacts.setDnd(db, actor, ada, true)).rejects.toThrow(/not found/);
        await expect(contacts.deleteContact(db, actor, ada)).rejects.toThrow(/not found/);
        expect(await contacts.listNotes(db, actor, ada)).toEqual([]);
        expect(await contacts.listTasks(db, actor, ada)).toEqual([]);
        expect(await contacts.listActivity(db, actor, ada)).toEqual([]);
      }
      expect((await contacts.listContacts(db, intruder)).rows).toEqual([]);
      expect((await contacts.getContact(db, owner, ada))?.name).toBe("Ada King");
    });

    it("cannot remove its notes or tasks by guessing their ids", async () => {
      const [note] = await contacts.listNotes(db, owner, ada);
      const [task] = await contacts.listTasks(db, owner, ada);
      for (const actor of [outsider, intruder]) {
        await contacts.deleteNote(db, actor, note.id);
        await contacts.deleteTask(db, actor, task.id);
        await contacts.setTaskCompleted(db, actor, task.id, false);
        await contacts.removeTag(db, actor, ada, "garage");
      }
      expect(await contacts.listNotes(db, owner, ada)).toHaveLength(1);
      expect((await contacts.listTasks(db, owner, ada))[0].completed).toBe(true);
      expect((await contacts.getContact(db, owner, ada))?.tags).toEqual(["garage"]);
    });
  });

  it("limits a rep with 'assigned only' to their own contacts", async () => {
    expect((await contacts.listContacts(db, rep)).rows).toEqual([]);
    expect(await contacts.getContact(db, rep, ada)).toBeNull();
    await test.admin.query("update contacts set assigned_to = $1 where id = $2", [s.rep, ada]);
    expect((await contacts.listContacts(db, rep)).rows.map((row) => row.name)).toEqual(["Ada King"]);
  });

  it("deletes softly: gone from every screen, and the email is free again", async () => {
    await contacts.deleteContact(db, owner, ada);
    expect(await contacts.getContact(db, owner, ada)).toBeNull();
    expect((await contacts.listContacts(db, owner, { search: "king" })).rows).toEqual([]);
    const kept = await test.admin.query("select deleted_at from contacts where id = $1", [ada]);
    expect(kept.rows[0].deleted_at).not.toBeNull();
    await contacts.createContact(db, owner, { firstName: "Ada", email: "ada@example.test" });
  });

  it("treats a malformed id as not found rather than an error", async () => {
    expect(await contacts.getContact(db, owner, "1; drop table contacts")).toBeNull();
    expect(await contacts.listNotes(db, owner, "nope")).toEqual([]);
  });
});
