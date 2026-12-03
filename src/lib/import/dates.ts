const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** The moment a wall-clock time in a time zone happened. */
export function zonedTimeToDate(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const format = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
  });
  // What the clock in that zone shows at `at`, as if it were UTC.
  const shown = (at: number) => {
    const parts = Object.fromEntries(format.formatToParts(new Date(at)).map((part) => [part.type, Number(part.value)]));
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  };
  let at = guess - (shown(guess) - guess);
  // A second pass settles times next to a daylight-saving change.
  at = guess - (shown(at) - at);
  return new Date(at);
}

/**
 * Reads the date styles the export uses, all in the business's time zone:
 * "Nov 14, 2026 | 11:14 AM", "Nov 14, 2026 11:14 AM", "Nov 14 2026, 9:05 am (CST)".
 * Returns null when the text is not a date.
 */
export function parseExportDate(text: string, timeZone: string): Date | null {
  const match = /^([A-Za-z]{3})[a-z]*\.? (\d{1,2}),? (\d{4})(?:[ ,|]+(\d{1,2}):(\d{2})\s*([AaPp][Mm]))?/.exec(text.trim());
  if (!match) return null;
  const month = MONTHS.indexOf(match[1].toLowerCase()) + 1;
  const day = Number(match[2]);
  const year = Number(match[3]);
  if (!month || day < 1 || day > 31) return null;
  let hour = match[4] ? Number(match[4]) % 12 : 0;
  if (match[6]?.toLowerCase() === "pm") hour += 12;
  const minute = match[5] ? Number(match[5]) : 0;
  if (hour > 23 || minute > 59) return null;
  return zonedTimeToDate(year, month, day, hour, minute, timeZone);
}
