import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Actor } from "../src/lib/contacts";
import { createDb, type Db } from "../src/lib/db";
import { getReport, readRange } from "../src/lib/reports";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

const CHICAGO = "America/Chicago";
/** Tuesday Dec 8 2026, 10:00 in the morning in Chicago. */
const NOW = new Date("2026-12-08T16:00:00Z");

let test: TestDb;
let db: Db;
let s: Seed;
let owner: Actor;

beforeAll(async () => {
  test = await createTestDb();
  s = await seed(test);
  db = createDb(test.url);
  owner = { userId: s.owner, locationId: s.locationA };

  const contact = async (location: string, name: string, source: string | null, added: string) =>
    (
      await test.admin.query(
        "insert into contacts (location_id, first_name, source, date_added) values ($1, $2, $3, $4) returning id",
        [location, name, source, added],
      )
    ).rows[0].id as string;
  // 11:30 at night on Dec 7 in Chicago: already Dec 8 in UTC, but it belongs to Dec 7.
  const ann = await contact(s.locationA, "Ann", "Facebook", "2026-12-08T05:30:00Z");
  await contact(s.locationA, "Ben", "Facebook", "2026-12-08T15:00:00Z");
  await contact(s.locationA, "Cat", " ", "2026-12-02T18:00:00Z");
  await contact(s.locationA, "Dan", "Google", "2026-11-20T18:00:00Z");
  await contact(s.locationA, "Old", "Google", "2026-10-20T18:00:00Z");
  await contact(s.locationB, "Theirs", "Facebook", "2026-12-08T15:00:00Z");

  await test.admin.query(
    `insert into opportunities (location_id, name, contact_id, pipeline_id, pipeline_stage_id, monetary_value, status, created_at, last_status_change_at)
     values ($1, 'Won', $2, $3, $4, 9000, 'won', '2026-12-05T18:00:00Z', '2026-12-06T18:00:00Z'),
            ($1, 'Lost', $2, $3, $4, 100, 'lost', '2026-10-01T18:00:00Z', '2026-12-06T18:00:00Z'),
            ($1, 'Open', $2, $3, $4, 500, 'open', '2026-12-05T18:00:00Z', '2026-12-05T18:00:00Z')`,
    [s.locationA, ann, s.pipeline, s.stageNew],
  );
  const calendar = (await test.admin.query("insert into calendars (location_id, name) values ($1, 'Estimates') returning id", [s.locationA])).rows[0].id;
  await test.admin.query(
    `insert into appointments (location_id, calendar_id, contact_id, title, start_time, end_time, status)
     values ($1, $2, $3, 'a', '2026-12-04T15:00:00Z', '2026-12-04T16:00:00Z', 'showed'),
            ($1, $2, $3, 'b', '2026-12-05T15:00:00Z', '2026-12-05T16:00:00Z', 'noshow'),
            ($1, $2, $3, 'c', '2026-12-08T22:00:00Z', '2026-12-08T23:00:00Z', 'confirmed'),
            ($1, $2, $3, 'd', '2026-11-01T15:00:00Z', '2026-11-01T16:00:00Z', 'showed')`,
    [s.locationA, calendar, ann],
  );
});

afterAll(async () => {
  await db.end();
  await test.close();
});

describe("reporting", () => {
  it("counts whole days at the business, ending with today", async () => {
    const report = await getReport(db, owner, { days: 7, timeZone: CHICAGO, now: NOW });
    expect(report.from.toISOString()).toBe("2026-12-02T06:00:00.000Z");
    expect(report.to.toISOString()).toBe("2026-12-09T06:00:00.000Z");
    expect(report.leads).toEqual({ count: 3, previous: 0 });
    expect(report.bucket).toBe("day");
    expect(report.leadsOverTime).toEqual([
      { start: "2026-12-02", count: 1 },
      { start: "2026-12-03", count: 0 },
      { start: "2026-12-04", count: 0 },
      { start: "2026-12-05", count: 0 },
      { start: "2026-12-06", count: 0 },
      { start: "2026-12-07", count: 1 },
      { start: "2026-12-08", count: 1 },
    ]);
  });

  it("breaks leads down by source with what came of them", async () => {
    const report = await getReport(db, owner, { days: 30, timeZone: CHICAGO, now: NOW });
    expect(report.leads).toEqual({ count: 4, previous: 1 });
    expect(report.sources).toEqual([
      { source: "Facebook", leads: 2, opportunities: 3, won: 1, wonValue: 9000 },
      { source: "Google", leads: 1, opportunities: 0, won: 0, wonValue: 0 },
      { source: "Not recorded", leads: 1, opportunities: 0, won: 0, wonValue: 0 },
    ]);
    expect(report.opportunities).toEqual({ created: 2, won: 1, wonValue: 9000, lost: 1 });
    expect(report.appointments).toEqual({ booked: 3, showed: 1, noShow: 1, cancelled: 0 });
  });

  it("groups by week over longer stretches and loses nothing", async () => {
    const report = await getReport(db, owner, { days: 90, timeZone: CHICAGO, now: NOW });
    expect(report.bucket).toBe("week");
    expect(report.leadsOverTime).toHaveLength(13);
    expect(report.leadsOverTime.reduce((sum, entry) => sum + entry.count, 0)).toBe(report.leads.count);
    expect(report.leads.count).toBe(5);
    expect(report.appointments.booked).toBe(4);
  });

  it("shows another business only its own numbers", async () => {
    const theirs = await getReport(db, { userId: s.outsider, locationId: s.locationB }, { days: 30, timeZone: CHICAGO, now: NOW });
    expect(theirs.leads.count).toBe(1);
    expect(theirs.opportunities.wonValue).toBe(0);
    const intruder = await getReport(db, { userId: s.outsider, locationId: s.locationA }, { days: 30, timeZone: CHICAGO, now: NOW });
    expect(intruder.leads.count).toBe(0);
    expect(intruder.sources).toEqual([]);
    expect(intruder.appointments.booked).toBe(0);
  });

  it("falls back to 30 days for a range that is not offered", () => {
    expect(readRange("90")).toBe(90);
    expect(readRange("12")).toBe(30);
    expect(readRange(undefined)).toBe(30);
  });
});
