/** Dates and times shown in the business's own time zone. */

export function formatDate(value: Date, timeZone: string): string {
  return value.toLocaleDateString("en-US", { timeZone, month: "short", day: "numeric", year: "numeric" });
}

export function formatTime(value: Date, timeZone: string): string {
  return value.toLocaleTimeString("en-US", { timeZone, hour: "2-digit", minute: "2-digit" });
}

export function formatDateTime(value: Date, timeZone: string): string {
  return `${formatDate(value, timeZone)}, ${formatTime(value, timeZone)}`;
}

/** "3 days ago" style, for the last-activity column. */
export function formatAgo(value: Date, now: Date = new Date()): string {
  const minutes = Math.max(0, Math.round((now.getTime() - value.getTime()) / 60000));
  if (minutes < 1) return "just now";
  const steps: [number, string][] = [
    [60, "minute"],
    [24, "hour"],
    [7, "day"],
    [4.35, "week"],
    [12, "month"],
    [Infinity, "year"],
  ];
  let amount = minutes;
  for (const [size, unit] of steps) {
    if (amount < size) {
      const whole = Math.floor(amount);
      return `${whole} ${unit}${whole === 1 ? "" : "s"} ago`;
    }
    amount /= size;
  }
  return "";
}

/** Up to two letters for the round badge beside a name. */
export function initials(name: string | null): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return "?";
  return (parts[0][0] + (parts.length > 1 ? parts[parts.length - 1][0] : "")).toUpperCase();
}

export function formatMoney(value: number): string {
  return value.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

const zoneOffset = (at: number, timeZone: string): number => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(new Date(at));
  const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
  return Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute"), get("second")) - at;
};

/**
 * What a person typed into a date or date-and-time box ("2026-12-08" or
 * "2026-12-08T09:30"), read as a clock time in the business's time zone.
 * Returns null when it is not a real date.
 */
export function zonedToUtc(local: string, timeZone: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(local.trim());
  if (!match) return null;
  const [year, month, day, hour, minute] = match.slice(1).map((part) => Number(part ?? 0));
  const wall = Date.UTC(year, month - 1, day, hour, minute);
  const check = new Date(wall);
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day || hour > 23 || minute > 59) return null;
  // Two passes settle the hour either side of a clock change.
  let at = wall - zoneOffset(wall, timeZone);
  at = wall - zoneOffset(at, timeZone);
  return new Date(at);
}

/** The calendar day ("2026-12-08") a moment falls on in the business's time zone. */
export function dayKey(value: Date, timeZone: string): string {
  return value.toLocaleDateString("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" });
}

/** Moves a calendar day ("2026-12-08") forward or back by whole days. */
export function addDays(day: string, amount: number): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date + amount)).toISOString().slice(0, 10);
}

/** "Mon, Dec 8" for a calendar day. */
export function formatDay(day: string): string {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date)).toLocaleDateString("en-US", {
    timeZone: "UTC",
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

/** The value a date-and-time box needs to show a moment in the business's time zone. */
export function toLocalInput(value: Date, timeZone: string): string {
  const time = value.toLocaleTimeString("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  return `${dayKey(value, timeZone)}T${time}`;
}
