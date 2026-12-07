import { afterAll, beforeAll, describe, expect, it } from "vitest";
import * as calendar from "../src/lib/calendar";
import * as contacts from "../src/lib/contacts";
import { getDashboard } from "../src/lib/dashboard";
import { createDb, type Db } from "../src/lib/db";
import { addDays, dayKey, formatDay, toLocalInput, zonedToUtc } from "../src/lib/format";
import { createTask, listAllTasks } from "../src/lib/tasks";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

const CHICAGO = "America/Chicago";
/** Tuesday Dec 8 2026, 10:00 in the morning in Chicago. */
const NOW = new Date("2026-12-08T16:00:00Z");

let test: TestDb;
let db: Db;
let s: Seed;
let owner: contacts.Actor;
let rep: contacts.Actor;
let outsider: contacts.Actor;
/** The outsider pretending to work in location A. */
let intruder: contacts.Actor;
let ada: string;
let bob: string;

beforeAll(async () => {
  test = await createTestDb();
  s = await seed(test);
  db = createDb(test.url);
  owner = { userId: s.owner, locationId: s.locationA };
  rep = { userId: s.rep, locationId: s.locationA };
  outsider = { userId: s.outsider, locationId: s.locationB };
  intruder = { userId: s.outsider, locationId: s.locationA };
  ada = await contacts.createContact(db, owner, { firstName: "Ada", lastName: "King", phone: "(312) 555-0100" });
  bob = await contacts.createContact(db, owner, { firstName: "Bob", lastName: "Stone" });
});

afterAll(async () => {
  await db.end();
  await test.close();
});

describe("clock times at the business", () => {
  it("reads a typed time as Chicago time, in winter and in summer", () => {
    expect(zonedToUtc("2026-12-08T09:30", CHICAGO)?.toISOString()).toBe("2026-12-08T15:30:00.000Z");
    expect(zonedToUtc("2026-07-01T09:30", CHICAGO)?.toISOString()).toBe("2026-07-01T14:30:00.000Z");
    expect(zonedToUtc("2026-12-08", CHICAGO)?.toISOString()).toBe("2026-12-08T06:00:00.000Z");
  });

  it("gets the hours right on the days the clocks change", () => {
    // Clocks go back on Nov 1 2026 and forward on Mar 14 2027.
    expect(zonedToUtc("2026-11-01T12:00", CHICAGO)?.toISOString()).toBe("2026-11-01T18:00:00.000Z");
    expect(zonedToUtc("2027-03-14T12:00", CHICAGO)?.toISOString()).toBe("2027-03-14T17:00:00.000Z");
  });

  it("refuses dates that do not exist", () => {
    for (const bad of ["", "tomorrow", "2026-02-30", "2026-13-01", "2026-12-08T25:00"]) {
      expect(zonedToUtc(bad, CHICAGO)).toBeNull();
    }
  });

  it("names the day a moment falls on at the business, not in London", () => {
    // 11 at night in Chicago is already the next day in UTC.
    const late = new Date("2026-12-09T05:00:00Z");
    expect(dayKey(late, CHICAGO)).toBe("2026-12-08");
    expect(toLocalInput(late, CHICAGO)).toBe("2026-12-08T23:00");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(formatDay("2026-12-08")).toBe("Tue, Dec 8");
  });
});

describe("all tasks on one screen", () => {
  it("stores a due time as typed at the business", async () => {
    await contacts.addTask(db, owner, ada, { title: "Call Ada back", dueDate: "2026-12-08T15:00" }, CHICAGO);
    const [task] = await contacts.listTasks(db, owner, ada);
    expect(task.dueDate?.toISOString()).toBe("2026-12-08T21:00:00.000Z");
  });

  it("sorts tasks into to do, overdue, due today and done", async () => {
    await createTask(db, owner, { title: "Send Bob the quote", dueDate: "2026-12-07T09:00", contactId: bob }, CHICAGO);
    await createTask(db, owner, { title: "Order flake", dueDate: "2026-12-08T08:00" }, CHICAGO);
    await createTask(db, owner, { title: "Next week check-in", dueDate: "2026-12-15T09:00", contactId: ada }, CHICAGO);
    await createTask(db, owner, { title: "Someday" }, CHICAGO);
    const finished = (await listAllTasks(db, owner, { timeZone: CHICAGO, now: NOW })).rows.find(
      (row) => row.title === "Someday",
    )!;
    await contacts.setTaskCompleted(db, owner, finished.id, true);

    const titles = async (filter: string) =>
      (await listAllTasks(db, owner, { filter, timeZone: CHICAGO, now: NOW })).rows.map((row) => row.title);
    expect(await titles("open")).toEqual(["Send Bob the quote", "Order flake", "Call Ada back", "Next week check-in"]);
    // The 8 AM task is today and already late; the 3 PM one is today and not late yet.
    expect(await titles("overdue")).toEqual(["Send Bob the quote", "Order flake"]);
    expect(await titles("today")).toEqual(["Order flake", "Call Ada back"]);
    expect(await titles("done")).toEqual(["Someday"]);
    expect(await titles("nonsense")).toEqual(await titles("open"));

    const { counts, rows } = await listAllTasks(db, owner, { timeZone: CHICAGO, now: NOW });
    expect(counts).toEqual({ open: 4, overdue: 2, today: 2, done: 1 });
    expect(rows.find((row) => row.title === "Send Bob the quote")).toMatchObject({ contactId: bob, contactName: "Bob Stone" });
    expect(rows.find((row) => row.title === "Order flake")?.contactId).toBeNull();
  });

  it("searches by task or by contact name, treating % as plain text", async () => {
    const find = async (search: string) =>
      (await listAllTasks(db, owner, { search, timeZone: CHICAGO, now: NOW })).rows.map((row) => row.title);
    expect(await find("quote")).toEqual(["Send Bob the quote"]);
    expect(await find("ada king")).toEqual(["Call Ada back", "Next week check-in"]);
    expect(await find("%")).toEqual([]);
  });

  it("refuses a task with no title, a bad date or a contact that is not theirs", async () => {
    await expect(createTask(db, owner, { title: " " }, CHICAGO)).rejects.toThrow(/title/);
    await expect(createTask(db, owner, { title: "x", dueDate: "2026-02-30" }, CHICAGO)).rejects.toThrow(/due date/);
    await expect(createTask(db, owner, { title: "x", contactId: "nope" }, CHICAGO)).rejects.toThrow(/not found/);
  });

  it("shows another business nothing and lets it add nothing", async () => {
    for (const actor of [outsider, intruder]) {
      const seen = await listAllTasks(db, actor, { filter: "all", timeZone: CHICAGO, now: NOW });
      expect(seen.rows).toEqual([]);
      expect(seen.counts).toEqual({ open: 0, overdue: 0, today: 0, done: 0 });
    }
    await expect(createTask(db, intruder, { title: "hacked" }, CHICAGO)).rejects.toThrow();
    await expect(createTask(db, intruder, { title: "hacked", contactId: ada }, CHICAGO)).rejects.toThrow();
    await expect(createTask(db, outsider, { title: "hacked", contactId: ada }, CHICAGO)).rejects.toThrow(/not found/);
  });

  it("hides tasks on contacts an assigned-only user cannot see", async () => {
    const seen = await listAllTasks(db, rep, { filter: "all", timeZone: CHICAGO, now: NOW });
    // Only the two tasks that belong to no contact.
    expect(seen.rows.map((row) => row.title)).toEqual(["Order flake", "Someday"]);
  });
});

describe("calendar", () => {
  let visit: string;

  it("makes the first calendar the first time it is needed, once", async () => {
    const first = await calendar.listCalendars(db, owner);
    expect(first).toHaveLength(1);
    expect(first[0]).toMatchObject({ name: "Estimates", slotMinutes: 60 });
    expect(await calendar.listCalendars(db, owner)).toEqual(first);
  });

  it("books an appointment at the time typed, for the calendar's usual length", async () => {
    visit = await calendar.createAppointment(
      db,
      owner,
      { contactId: ada, start: "2026-12-10T13:30", address: "12 Main St, Chicago", notes: "Two-car garage" },
      CHICAGO,
    );
    const booked = await calendar.getAppointment(db, owner, visit);
    expect(booked).toMatchObject({
      title: "Estimates with Ada King",
      contactName: "Ada King",
      contactPhone: "+13125550100",
      calendarName: "Estimates",
      address: "12 Main St, Chicago",
      status: "confirmed",
    });
    expect(booked?.start.toISOString()).toBe("2026-12-10T19:30:00.000Z");
    expect(booked?.end.toISOString()).toBe("2026-12-10T20:30:00.000Z");
  });

  it("refuses a booking with no contact, no time or a silly length", async () => {
    const good = { contactId: ada, start: "2026-12-10T09:00" };
    await expect(calendar.createAppointment(db, owner, { ...good, contactId: "" }, CHICAGO)).rejects.toThrow(/who/);
    await expect(calendar.createAppointment(db, owner, { ...good, start: "" }, CHICAGO)).rejects.toThrow(/date and a time/);
    await expect(calendar.createAppointment(db, owner, { ...good, start: "2026-12-10" }, CHICAGO)).rejects.toThrow(/date and a time/);
    await expect(calendar.createAppointment(db, owner, { ...good, minutes: "0" }, CHICAGO)).rejects.toThrow(/Length/);
    await expect(calendar.createAppointment(db, owner, { ...good, minutes: "abc" }, CHICAGO)).rejects.toThrow(/Length/);
    await expect(
      calendar.createAppointment(db, owner, { ...good, calendarId: s.pipeline }, CHICAGO),
    ).rejects.toThrow(/calendar was not found/);
  });

  it("lists a week's appointments in order and each contact's own", async () => {
    await calendar.createAppointment(db, owner, { contactId: bob, start: "2026-12-09T08:00", minutes: 30, title: "Basement look" }, CHICAGO);
    await calendar.createAppointment(db, owner, { contactId: bob, start: "2026-12-20T08:00" }, CHICAGO);
    const week = await calendar.listAppointments(db, owner, {
      from: zonedToUtc("2026-12-06", CHICAGO)!,
      to: zonedToUtc("2026-12-13", CHICAGO)!,
    });
    expect(week.map((entry) => entry.title)).toEqual(["Basement look", "Estimates with Ada King"]);
    expect((await calendar.listContactAppointments(db, owner, bob)).map((entry) => dayKey(entry.start, CHICAGO))).toEqual([
      "2026-12-20",
      "2026-12-09",
    ]);
  });

  it("moves an appointment and keeps its length", async () => {
    await calendar.rescheduleAppointment(db, owner, visit, { start: "2026-12-11T10:00" }, CHICAGO);
    const moved = await calendar.getAppointment(db, owner, visit);
    expect(moved?.start.toISOString()).toBe("2026-12-11T16:00:00.000Z");
    expect(moved?.end.toISOString()).toBe("2026-12-11T17:00:00.000Z");
    await expect(calendar.rescheduleAppointment(db, owner, visit, { start: "" }, CHICAGO)).rejects.toThrow(/date and a time/);
  });

  it("marks how it went and refuses made-up statuses", async () => {
    await calendar.setAppointmentStatus(db, owner, visit, "showed");
    expect((await calendar.getAppointment(db, owner, visit))?.status).toBe("showed");
    await expect(calendar.setAppointmentStatus(db, owner, visit, "hacked")).rejects.toThrow(/Unknown/);
    await calendar.setAppointmentStatus(db, owner, visit, "confirmed");
  });

  it("records bookings and changes in the event log", async () => {
    const types = await test.admin.query(
      "select type from events where object_table = 'appointments' and object_id = $1 order by id",
      [visit],
    );
    expect(types.rows.map((row) => row.type)).toEqual(
      expect.arrayContaining(["AppointmentCreate", "AppointmentUpdate"]),
    );
  });

  it("keeps another business out, even with the right ids", async () => {
    for (const actor of [outsider, intruder]) {
      expect(await calendar.getAppointment(db, actor, visit)).toBeNull();
      expect(await calendar.listContactAppointments(db, actor, ada)).toEqual([]);
      expect(
        await calendar.listAppointments(db, actor, { from: new Date("2026-01-01"), to: new Date("2028-01-01") }),
      ).toEqual([]);
      await calendar.setAppointmentStatus(db, actor, visit, "cancelled");
      await calendar.deleteAppointment(db, actor, visit);
      await expect(calendar.rescheduleAppointment(db, actor, visit, { start: "2027-01-01T09:00" }, CHICAGO)).rejects.toThrow();
      await expect(calendar.createAppointment(db, actor, { contactId: ada, start: "2027-01-01T09:00" }, CHICAGO)).rejects.toThrow();
    }
    expect(await calendar.getAppointment(db, owner, visit)).toMatchObject({ status: "confirmed" });
    // The outsider's own business got its own calendar and none of ours.
    expect((await calendar.listCalendars(db, outsider))[0].id).not.toBe((await calendar.listCalendars(db, owner))[0].id);
  });

  it("stops an appointment being filed on another business's calendar", async () => {
    const theirs = (await calendar.listCalendars(db, outsider))[0].id;
    await expect(
      test.admin.query(
        `insert into appointments (location_id, calendar_id, contact_id, title, start_time, end_time)
         values ($1, $2, $3, 'x', now(), now() + interval '1 hour')`,
        [s.locationA, theirs, ada],
      ),
    ).rejects.toThrow(/does not belong/);
    await expect(
      test.admin.query(
        `insert into appointments (location_id, calendar_id, contact_id, title, start_time, end_time)
         select $1, id, $2, 'x', now(), now() from calendars where location_id = $1`,
        [s.locationA, ada],
      ),
    ).rejects.toThrow();
  });

  it("hides appointments for contacts an assigned-only user cannot see", async () => {
    expect(
      await calendar.listAppointments(db, rep, { from: new Date("2026-01-01"), to: new Date("2028-01-01") }),
    ).toEqual([]);
  });

  it("deletes an appointment", async () => {
    const extra = await calendar.createAppointment(db, owner, { contactId: ada, start: "2026-12-30T09:00" }, CHICAGO);
    await calendar.deleteAppointment(db, owner, extra);
    expect(await calendar.getAppointment(db, owner, extra)).toBeNull();
  });
});

describe("dashboard", () => {
  it("adds up leads, pipeline, tasks and upcoming appointments", async () => {
    const add = (name: string, stage: string, value: number, contact: string) =>
      test.admin.query(
        `insert into opportunities (location_id, name, contact_id, pipeline_id, pipeline_stage_id, monetary_value)
         values ($1, $2, $3, $4, $5, $6)`,
        [s.locationA, name, contact, s.pipeline, stage, value],
      );
    await add("Garage", s.stageNew, 4000, ada);
    await add("Basement", s.stageNew, 2500, bob);
    await add("Shop floor", s.stageQuoted, 9000, bob);
    await test.admin.query(
      `insert into opportunities (location_id, name, contact_id, pipeline_id, pipeline_stage_id, monetary_value, status, last_status_change_at)
       values ($1, 'Won job', $2, $3, $4, 12000, 'won', $5), ($1, 'Lost job', $2, $3, $4, 3000, 'lost', $5),
              ($1, 'Old win', $2, $3, $4, 7000, 'won', $6)`,
      [s.locationA, ada, s.pipeline, s.stageQuoted, new Date(NOW.getTime() - 86400000), new Date("2026-01-01")],
    );

    // Contacts were added "now" in real time; measure from just after that.
    const now = new Date();
    const data = await getDashboard(db, owner, CHICAGO, now);
    expect(data.leads).toEqual({ last7: 2, last30: 2, previous30: 0 });
    expect(data.pipeline).toMatchObject({ name: "Sales", openCount: 3, openValue: 15500 });
    expect(data.pipeline.stages.map((stage) => [stage.name, stage.count, stage.value])).toEqual([
      ["New lead", 2, 6500],
      ["Quoted", 1, 9000],
    ]);
    expect(data.unworked).toEqual({ count: 2, value: 6500 });
    expect(data.recentLeads.map((lead) => lead.name).sort()).toEqual(["Ada King", "Bob Stone"]);

    const then = await getDashboard(db, owner, CHICAGO, NOW);
    expect(then.won).toEqual({ count: 1, value: 12000 });
    expect(then.lost).toEqual({ count: 1 });
    expect(then.tasks).toEqual({ overdue: 2, today: 2, open: 4 });
    expect(then.upcoming.map((entry) => entry.title)).toEqual([
      "Basement look",
      "Estimates with Ada King",
      "Estimates with Bob Stone",
    ]);
  });

  it("shows another business only zeros", async () => {
    for (const actor of [outsider, intruder]) {
      const data = await getDashboard(db, actor, CHICAGO, NOW);
      expect(data.leads.last30).toBe(0);
      expect(data.pipeline.openCount).toBe(0);
      expect(data.won.value).toBe(0);
      expect(data.tasks.open).toBe(0);
      expect(data.upcoming).toEqual([]);
      expect(data.recentLeads).toEqual([]);
    }
  });
});

describe("light or dark", () => {
  const themeOf = async (userId: string) =>
    (await test.admin.query("select theme from users where id = $1", [userId])).rows[0].theme;

  it("starts everyone on light", async () => {
    expect(await themeOf(s.owner)).toBe("light");
  });

  it("lets a person change their own and nobody else's", async () => {
    await test.as(s.owner, (client) => client.query("update users set theme = 'dark' where id = $1", [s.owner]));
    expect(await themeOf(s.owner)).toBe("dark");
    const other = await test.as(s.owner, (client) => client.query("update users set theme = 'dark' where id = $1", [s.rep]));
    expect(other.rowCount).toBe(0);
    expect(await themeOf(s.rep)).toBe("light");
  });

  it("only takes light or dark", async () => {
    await expect(
      test.as(s.owner, (client) => client.query("update users set theme = 'pink' where id = $1", [s.owner])),
    ).rejects.toThrow();
  });
});
