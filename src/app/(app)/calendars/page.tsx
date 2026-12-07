import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { listAppointments } from "@/lib/calendar";
import { db } from "@/lib/db";
import { addDays, dayKey, formatDay, formatTime, zonedToUtc } from "@/lib/format";
import { requireUser } from "@/lib/session";
import { StatusChip } from "./status-chip";

export const metadata: Metadata = { title: "Calendars" };

export default function CalendarsPage({ searchParams }: PageProps<"/calendars">) {
  return (
    <>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-background px-6 py-3">
        <h1 className="text-lg font-semibold">Calendars</h1>
        <Link href="/calendars/new" className="flex h-9 items-center rounded-md bg-accent px-4 text-sm font-medium text-white">
          + New appointment
        </Link>
      </header>
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading the calendar…</p>}>
          <Week searchParams={searchParams} />
        </Suspense>
      </div>
    </>
  );
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
const weekday = (day: string) => {
  const [year, month, date] = day.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, date)).getUTCDay();
};
const navClass = "flex h-9 items-center rounded-md border border-line bg-background px-3 text-sm font-medium";

async function Week({ searchParams }: Pick<PageProps<"/calendars">, "searchParams">) {
  const user = await requireUser();
  const params = await searchParams;
  const today = dayKey(new Date(), user.timezone);
  const asked = first(params.week);
  const anchor = zonedToUtc(asked, user.timezone) ? asked.slice(0, 10) : today;
  // Weeks run Sunday to Saturday.
  const start = addDays(anchor, -weekday(anchor));
  const days = Array.from({ length: 7 }, (_, index) => addDays(start, index));
  const appointments = await listAppointments(
    db(),
    { userId: user.userId, locationId: user.locationId },
    { from: zonedToUtc(start, user.timezone)!, to: zonedToUtc(addDays(start, 7), user.timezone)! },
  );
  const byDay = new Map<string, typeof appointments>();
  for (const appointment of appointments) {
    const key = dayKey(appointment.start, user.timezone);
    byDay.set(key, [...(byDay.get(key) ?? []), appointment]);
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/calendars?week=${addDays(start, -7)}`} className={navClass} aria-label="Previous week">
          ‹ Prev
        </Link>
        <Link href="/calendars" className={navClass}>
          Today
        </Link>
        <Link href={`/calendars?week=${addDays(start, 7)}`} className={navClass} aria-label="Next week">
          Next ›
        </Link>
        <p className="ml-2 text-sm font-semibold">
          {formatDay(days[0])} to {formatDay(days[6])}
        </p>
        <p className="ml-auto text-sm text-muted">
          {appointments.length} {appointments.length === 1 ? "appointment" : "appointments"} this week
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3 md:grid-cols-7 md:gap-2">
        {days.map((day) => {
          const list = byDay.get(day) ?? [];
          const isToday = day === today;
          return (
            <section
              key={day}
              aria-label={formatDay(day)}
              className={`flex min-w-0 flex-col rounded-lg border bg-background md:min-h-72 ${isToday ? "border-accent" : "border-line"}`}
            >
              <h2 className={`flex items-center justify-between gap-2 border-b border-line px-3 py-2 text-xs font-semibold ${isToday ? "text-accent" : "text-muted"}`}>
                <span>
                  {formatDay(day)}
                  {isToday ? " · Today" : ""}
                </span>
                <Link
                  href={`/calendars/new?day=${day}`}
                  aria-label={`New appointment on ${formatDay(day)}`}
                  className="flex h-6 w-6 items-center justify-center rounded border border-line text-sm text-muted hover:border-accent hover:text-accent"
                >
                  +
                </Link>
              </h2>
              {list.length ? (
                <ul className="flex flex-col gap-2 p-2">
                  {list.map((appointment) => (
                    <li key={appointment.id}>
                      <Link
                        href={`/calendars/${appointment.id}`}
                        className="block rounded-md border-l-4 border-accent bg-surface p-2 text-sm hover:bg-accent/10"
                      >
                        <span className="block text-xs font-semibold">
                          {formatTime(appointment.start, user.timezone)}
                        </span>
                        <span className="block break-words font-medium">{appointment.contactName}</span>
                        <span className="block break-words text-xs text-muted">{appointment.title}</span>
                        <span className="mt-1 block">
                          <StatusChip status={appointment.status} />
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="p-3 text-xs text-muted">Nothing booked</p>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
