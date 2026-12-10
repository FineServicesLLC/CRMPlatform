import type { Metadata } from "next";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";
import { getDashboard } from "@/lib/dashboard";
import { db } from "@/lib/db";
import { formatAgo, formatDateTime, formatMoney } from "@/lib/format";
import { requireUser } from "@/lib/session";

export const metadata: Metadata = { title: "Dashboard" };

export default function DashboardPage() {
  return (
    <>
      <header className="border-b border-line bg-background px-6 py-3">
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

const card = "overflow-hidden rounded-lg bg-background md:border md:border-line";
const money = (value: number) => formatMoney(value).replace(/\.00$/, "");

/** One line in "Needs you": a colored round icon, what needs doing, and a chevron. */
function NeedsRow({ icon, tint, title, detail, href }: { icon: IconName; tint: string; title: string; detail: string; href: string }) {
  return (
    <li className="border-t border-line first:border-t-0">
      <Link href={href} className="flex min-h-14 items-center gap-3 px-4 py-2.5">
        <span aria-hidden="true" className={`flex size-10 shrink-0 items-center justify-center rounded-full text-white ${tint}`}>
          <Icon name={icon} size={20} strokeWidth={2} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-medium">{title}</span>
          <span className="block truncate text-sm text-muted">{detail}</span>
        </span>
        <Icon name="chevron" size={18} strokeWidth={2.2} className="shrink-0 text-muted" />
      </Link>
    </li>
  );
}

function Stat({ label, value, detail, href, alert }: { label: string; value: ReactNode; detail: ReactNode; href: string; alert?: boolean }) {
  return (
    <Link href={href} className={`${card} block p-4 hover:border-accent`}>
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
      {/* On a phone the screen opens on what needs a person today, then the numbers. */}
      <section aria-labelledby="needs-you" className="md:hidden">
        <h2 id="needs-you" className="px-4 pb-1.5 text-[13px] font-semibold uppercase tracking-wide text-muted">
          Needs you
        </h2>
        <ul className={card}>
          {unworked.count > 0 ? (
            <NeedsRow
              icon="bell"
              tint="bg-[#b45309]"
              title={`${unworked.count} new ${unworked.count === 1 ? "lead" : "leads"} waiting`}
              detail={`No first touch yet · ${money(unworked.value)}`}
              href="/opportunities"
            />
          ) : null}
          {tasks.overdue > 0 ? (
            <NeedsRow
              icon="check"
              tint="bg-[#b42318]"
              title={`${tasks.overdue} overdue ${tasks.overdue === 1 ? "task" : "tasks"}`}
              detail={`${tasks.today} more due today`}
              href="/tasks?show=overdue"
            />
          ) : null}
          {unworked.count === 0 && tasks.overdue === 0 ? (
            <NeedsRow icon="check" tint="bg-accent" title="You're all caught up" detail="No waiting leads or overdue tasks" href="/tasks" />
          ) : null}
        </ul>
      </section>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="New leads, last 7 days"
          value={leads.last7}
          detail={`${leads.last30} in the last 30 days, ${leads.previous30} in the 30 before`}
          href="/contacts"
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
        />
        <Stat
          label="Open pipeline"
          value={money(pipeline.openValue)}
          detail={`${pipeline.openCount} open ${pipeline.openCount === 1 ? "opportunity" : "opportunities"}`}
          href="/opportunities"
        />
        <Stat
          label="Won, last 30 days"
          value={money(won.value)}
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
