import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { getDashboard, type Dashboard } from "@/lib/dashboard";
import { db } from "@/lib/db";
import { addDays, dayKey, formatAgo, formatDateTime, formatMoney, formatTime, initials } from "@/lib/format";
import { formatPhone } from "@/lib/contacts";
import { requireUser } from "@/lib/session";

export const metadata: Metadata = { title: "Dashboard" };

export default function DashboardPage() {
  return (
    <>
      <header className="hidden border-b border-line bg-background px-6 py-3 md:block">
        <h1 className="text-lg font-semibold">Dashboard</h1>
      </header>
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading your numbers…</p>}>
          <Numbers />
        </Suspense>
      </div>
    </>
  );
}

const card = "overflow-hidden rounded-lg border border-line bg-background";
/** Short money for big numbers on a phone: $29.7k. */
const shortMoney = (value: number) =>
  value >= 1000 ? `$${(value / 1000).toFixed(value >= 100000 ? 0 : 1).replace(/\.0$/, "")}k` : money(value);
const bigButton = "flex h-14 min-w-0 flex-1 items-center justify-center gap-2 rounded-2xl text-base font-bold";
const daysSince = (from: Date, now: Date) => Math.max(0, Math.floor((now.getTime() - from.getTime()) / 86400000));
const money = (value: number) => formatMoney(value).replace(/\.00$/, "");

function Stat({ label, value, detail, href, alert, className = "" }: { label: string; value: ReactNode; detail: ReactNode; href: string; alert?: boolean; className?: string }) {
  return (
    <Link href={href} className={`${card} block p-4 hover:border-accent ${className}`}>
      <p className="text-[13px] font-medium text-muted md:text-xs md:font-semibold">{label}</p>
      <p className={`mt-1 text-[28px] font-bold leading-tight tracking-tight tabular-nums md:text-2xl md:font-semibold ${alert ? "text-danger" : ""}`}>{value}</p>
      <p className="mt-1 text-[13px] text-muted md:text-xs">{detail}</p>
    </Link>
  );
}

async function Numbers() {
  const user = await requireUser();
  const now = new Date();
  const data = await getDashboard(db(), { userId: user.userId, locationId: user.locationId }, user.timezone, now);
  const { leads, pipeline, won, lost, unworked, tasks } = data;
  const closed = won.count + lost.count;
  const widest = Math.max(1, ...pipeline.stages.map((stage) => stage.count));

  return (
    <div className="flex flex-col gap-4">
      <Today data={data} name={user.name} timeZone={user.timezone} now={now} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="New leads, last 7 days"
          value={leads.last7}
          detail={`${leads.last30} in the last 30 days, ${leads.previous30} in the 30 before`}
          href="/contacts"
          className="hidden md:block"
        />
        <Stat
          label="Leads waiting on a first touch"
          value={unworked.count}
          detail={
            pipeline.stages[0]
              ? `Still in "${pipeline.stages[0].name}", worth ${money(unworked.value)}`
              : "No pipeline yet"
          }
          href="/opportunities"
          alert={unworked.count > 0}
          className="hidden md:block"
        />
        <Stat
          label="Open pipeline"
          value={<><span className="md:hidden">{shortMoney(pipeline.openValue)}</span><span className="hidden md:inline">{money(pipeline.openValue)}</span></>}
          detail={`${pipeline.openCount} open ${pipeline.openCount === 1 ? "opportunity" : "opportunities"}`}
          href="/opportunities"
        />
        <Stat
          label="Won, last 30 days"
          value={<span className="text-accent md:text-foreground"><span className="md:hidden">{shortMoney(won.value)}</span><span className="hidden md:inline">{money(won.value)}</span></span>}
          detail={
            closed
              ? `${won.count} won, ${lost.count} lost (${Math.round((won.count / closed) * 100)}% close rate)`
              : "Nothing closed in the last 30 days"
          }
          href="/opportunities"
        />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className={card} aria-label="Tasks">
          <h2 className="flex items-center justify-between border-b border-line px-4 py-3 text-sm font-semibold">
            Tasks
            <Link href="/tasks" className="text-xs font-medium text-accent">
              See all
            </Link>
          </h2>
          <div className="grid grid-cols-3 divide-x divide-line text-center">
            {[
              { label: "Overdue", count: tasks.overdue, show: "overdue", alert: tasks.overdue > 0 },
              { label: "Due today", count: tasks.today, show: "today" },
              { label: "To do", count: tasks.open, show: "open" },
            ].map((item) => (
              <Link key={item.show} href={`/tasks?show=${item.show}`} className="p-4 hover:bg-surface">
                <span className={`block text-2xl font-semibold tabular-nums ${item.alert ? "text-danger" : ""}`}>{item.count}</span>
                <span className="block text-xs text-muted">{item.label}</span>
              </Link>
            ))}
          </div>
        </section>

        <section className={card} aria-label="Upcoming appointments">
          <h2 className="flex items-center justify-between border-b border-line px-4 py-3 text-sm font-semibold">
            Upcoming appointments
            <Link href="/calendars" className="text-xs font-medium text-accent">
              Calendar
            </Link>
          </h2>
          {data.upcoming.length ? (
            <ul className="divide-y divide-line">
              {data.upcoming.map((appointment) => (
                <li key={appointment.id}>
                  <Link href={`/calendars/${appointment.id}`} className="flex flex-wrap justify-between gap-x-3 px-4 py-2.5 text-sm hover:bg-surface">
                    <span className="min-w-0 break-words font-medium">{appointment.contactName}</span>
                    <span className="text-muted">{formatDateTime(appointment.start, user.timezone)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="p-4 text-sm text-muted">
              Nothing booked in the next two weeks.{" "}
              <Link href="/calendars/new" className="font-medium text-accent">
                Book one
              </Link>
            </p>
          )}
        </section>

        <section className={card} aria-label="Pipeline by stage">
          <h2 className="flex items-center justify-between border-b border-line px-4 py-3 text-sm font-semibold">
            {pipeline.name ? `Pipeline: ${pipeline.name}` : "Pipeline"}
            <Link href="/opportunities" className="text-xs font-medium text-accent">
              Open board
            </Link>
          </h2>
          {pipeline.stages.length ? (
            <ul className="flex flex-col gap-3 p-4">
              {pipeline.stages.map((stage) => (
                <li key={stage.id} className="text-sm">
                  <div className="flex justify-between gap-3">
                    <span className="min-w-0 break-words">{stage.name}</span>
                    <span className="shrink-0 tabular-nums text-muted">
                      {stage.count} · {money(stage.value)}
                    </span>
                  </div>
                  <div className="mt-1 h-2 rounded-full bg-surface">
                    <div className="h-2 rounded-full bg-accent" style={{ width: `${(stage.count / widest) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="p-4 text-sm text-muted">No pipeline yet.</p>
          )}
        </section>

        <section className={card} aria-label="Newest leads">
          <h2 className="flex items-center justify-between border-b border-line px-4 py-3 text-sm font-semibold">
            Newest leads
            <Link href="/contacts" className="text-xs font-medium text-accent">
              All contacts
            </Link>
          </h2>
          {data.recentLeads.length ? (
            <ul className="divide-y divide-line">
              {data.recentLeads.map((lead) => (
                <li key={lead.id}>
                  <Link href={`/contacts/${lead.id}`} className="flex flex-wrap justify-between gap-x-3 px-4 py-2.5 text-sm hover:bg-surface">
                    <span className="min-w-0 break-words font-medium">{lead.name}</span>
                    <span className="text-muted">
                      {lead.source ? `${lead.source} · ` : ""}
                      {formatAgo(lead.dateAdded, now)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="p-4 text-sm text-muted">No contacts yet.</p>
          )}
        </section>
      </div>
    </div>
  );
}

/**
 * On a phone, Home opens on the day's work: the next booked job with Go, Call
 * and Text, then the new leads to call back. The numbers come after.
 */
function Today({ data, name, timeZone, now }: { data: Dashboard; name: string; timeZone: string; now: Date }) {
  const hour = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hourCycle: "h23", timeZone }).format(now));
  const greeting = hour < 12 ? "Morning" : hour < 17 ? "Afternoon" : "Evening";
  const firstName = name.trim().split(/\s+/)[0] ?? "";
  const date = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "short", day: "numeric", timeZone }).format(now);
  const next = data.upcoming[0];
  const today = dayKey(now, timeZone);

  return (
    <div className="flex flex-col gap-3 md:hidden">
      <div className="px-1 pb-1">
        <p className="text-[13px] font-semibold uppercase tracking-wider text-accent">{date}</p>
        <h1 className="text-[34px] font-extrabold leading-tight tracking-tight">
          {greeting}
          {firstName ? `, ${firstName}` : ""}
        </h1>
      </div>

      <h2 className="flex items-baseline justify-between px-1 pt-2 text-xl font-bold tracking-tight">
        Next job
        <Link href="/calendars" className="text-[15px] font-semibold text-accent">
          Calendar
        </Link>
      </h2>
      {next ? (
        <section aria-label="Next job" className="rounded-xl border border-accent/40 bg-gradient-to-br from-accent/15 to-background to-70% p-4">
          <div className="flex items-center justify-between gap-3">
            <span className="rounded-lg bg-accent/15 px-2.5 py-1 text-[13px] font-bold text-accent">{next.calendarName}</span>
            <span className="text-[15px] font-bold text-accent">
              {dayKey(next.start, timeZone) === today
                ? formatTime(next.start, timeZone)
                : dayKey(next.start, timeZone) === addDays(today, 1)
                  ? `Tomorrow ${formatTime(next.start, timeZone)}`
                  : formatDateTime(next.start, timeZone)}
            </span>
          </div>
          <Link href={`/calendars/${next.id}`} className="mt-3 block text-2xl font-extrabold leading-tight tracking-tight">
            {next.title || next.contactName}
          </Link>
          <p className="mt-1 text-muted">{[next.contactName, next.address].filter(Boolean).join(" · ")}</p>
          <div className="mt-4 flex gap-2">
            {next.address ? (
              <a href={`https://maps.apple.com/?daddr=${encodeURIComponent(next.address)}`} className={`${bigButton} bg-accent text-on-accent`}>
                <Icon name="navigate" size={20} strokeWidth={2.4} />
                Go
              </a>
            ) : null}
            {next.contactPhone ? (
              <a href={`tel:${next.contactPhone}`} className={`${bigButton} border border-line bg-surface`}>
                <Icon name="phone" size={20} strokeWidth={2.2} />
                Call
              </a>
            ) : null}
            <Link prefetch={false} href={`/conversations?contact=${next.contactId}&view=text`} className={`${bigButton} border border-line bg-surface`}>
              <Icon name="inbox" size={20} strokeWidth={2.2} />
              Text
            </Link>
          </div>
        </section>
      ) : (
        <section aria-label="Next job" className={`${card} flex items-center justify-between gap-3 p-4`}>
          <p className="text-muted">Nothing booked in the next two weeks.</p>
          <Link href="/calendars/new" className="flex h-11 shrink-0 items-center rounded-xl bg-accent px-4 font-bold text-on-accent">
            Book one
          </Link>
        </section>
      )}

      <h2 className="flex items-baseline justify-between px-1 pt-3 text-xl font-bold tracking-tight">
        Call these back
        <Link href="/opportunities" className="text-[15px] font-semibold text-accent">
          All leads
        </Link>
      </h2>
      {data.waiting.length ? (
        <ul className="flex flex-col gap-2.5">
          {data.waiting.map((lead) => (
            <li key={lead.id} className={`${card} flex items-center gap-3 p-3.5`}>
              <Link href={`/opportunities/${lead.id}`} className="flex min-w-0 flex-1 items-center gap-3">
                <span aria-hidden="true" className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-accent/15 font-bold text-accent">
                  {initials(lead.contactName)}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-[17px] font-semibold">{lead.contactName}</span>
                  <span className="flex gap-1 text-sm text-muted">
                    <span className="truncate">{lead.name.split(",")[0]}</span>
                    <span className="shrink-0">
                      · <b className="font-semibold text-foreground tabular-nums">{money(lead.value)}</b> ·{" "}
                      <span className="text-warn">{daysSince(lead.since, now) ? `${daysSince(lead.since, now)}d` : "today"}</span>
                    </span>
                  </span>
                </span>
              </Link>
              {lead.phone ? (
                <a
                  href={`tel:${lead.phone}`}
                  aria-label={`Call ${lead.contactName}, ${formatPhone(lead.phone)}`}
                  className="flex size-13 shrink-0 items-center justify-center rounded-2xl bg-accent text-on-accent"
                >
                  <Icon name="phone" size={22} strokeWidth={2.4} />
                </a>
              ) : (
                <Link
                  prefetch={false}
                  href={`/conversations?contact=${lead.contactId}`}
                  aria-label={`Message ${lead.contactName}`}
                  className="flex size-13 shrink-0 items-center justify-center rounded-2xl bg-accent text-on-accent"
                >
                  <Icon name="inbox" size={22} strokeWidth={2.4} />
                </Link>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className={`${card} p-4 text-muted`}>No new leads waiting. Nice work.</p>
      )}
      <div className="h-1" />
    </div>
  );
}
