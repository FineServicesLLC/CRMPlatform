import { describe, expect, it } from "vitest";
import { parseCsv } from "../src/lib/import/csv";
import { parseExportDate, zonedTimeToDate } from "../src/lib/import/dates";

describe("reading CSV files", () => {
  it("handles quotes, commas, line breaks and a byte-order mark", () => {
    const text = '﻿"Name","Note",Plain\r\n"Ada ""The Countess"" L.","line one\nline two, with comma",x\r\n\r\nGrace,,"y"\n';
    expect(parseCsv(text)).toEqual([
      { Name: 'Ada "The Countess" L.', Note: "line one\nline two, with comma", Plain: "x" },
      { Name: "Grace", Note: "", Plain: "y" },
    ]);
  });

  it("fills missing cells and survives an empty file", () => {
    expect(parseCsv("a,b,c\n1")).toEqual([{ a: "1", b: "", c: "" }]);
    expect(parseCsv("")).toEqual([]);
    expect(parseCsv("only,a,header\n")).toEqual([]);
  });

  it("refuses a file cut off inside a quote", () => {
    expect(() => parseCsv('a\n"unfinished')).toThrow(/quoted/);
  });
});

describe("reading export dates", () => {
  const chicago = "America/Chicago";

  it("converts Central time to the true moment, in winter and summer", () => {
    expect(zonedTimeToDate(2026, 12, 2, 8, 42, chicago).toISOString()).toBe("2026-12-02T14:42:00.000Z");
    expect(zonedTimeToDate(2026, 7, 4, 12, 0, chicago).toISOString()).toBe("2026-07-04T17:00:00.000Z");
    // The night the clocks go back (Nov 1, 2026).
    expect(zonedTimeToDate(2026, 11, 1, 0, 30, chicago).toISOString()).toBe("2026-11-01T05:30:00.000Z");
    expect(zonedTimeToDate(2026, 11, 1, 3, 0, chicago).toISOString()).toBe("2026-11-01T09:00:00.000Z");
  });

  it("reads each style the export uses", () => {
    expect(parseExportDate("Dec 2, 2026 | 08:42 AM", chicago)?.toISOString()).toBe("2026-12-02T14:42:00.000Z");
    expect(parseExportDate("Nov 14, 2026 11:14 AM", chicago)?.toISOString()).toBe("2026-11-14T17:14:00.000Z");
    expect(parseExportDate("Oct 11 2026, 3:25 am (CST)", chicago)?.toISOString()).toBe("2026-10-11T08:25:00.000Z");
    expect(parseExportDate("Nov 3, 2026 | 12:05 AM", chicago)?.toISOString()).toBe("2026-11-03T06:05:00.000Z");
    expect(parseExportDate("Nov 3, 2026 | 12:05 PM", chicago)?.toISOString()).toBe("2026-11-03T18:05:00.000Z");
    expect(parseExportDate("Oct 11, 2026", chicago)?.toISOString()).toBe("2026-10-11T05:00:00.000Z");
  });

  it("returns nothing for text that is not a date", () => {
    for (const bad of ["", "—", "3 days ago", "Foo 3, 2026", "Nov 45, 2026"]) {
      expect(parseExportDate(bad, chicago)).toBeNull();
    }
  });
});
