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
