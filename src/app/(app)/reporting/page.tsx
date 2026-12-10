import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { db } from "@/lib/db";
import { addDays, formatDay, formatMoney } from "@/lib/format";
import { getReport, readRange, REPORT_RANGES } from "@/lib/reports";
import { requireUser } from "@/lib/session";

export const metadata: Metadata = { title: "Reporting" };

export default function ReportingPage({ searchParams }: PageProps<"/reporting">) {
  return (
    <>
      <header className="border-b border-line bg-background px-6 py-3">
        <h1 className="text-lg font-semibold">Reporting</h1>
      </header>
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Adding it up…</p>}>
          <Numbers searchParams={searchParams} />
        </Suspense>
      </div>
    </>
  );
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
const card = "rounded-lg border border-line bg-background";
const money = (value: number) => formatMoney(value).replace(/\.00$/, "");
const RANGE_LABEL: Record<number, string> = { 7: "7 days", 30: "30 days", 90: "90 days", 365: "12 months" };
const percent = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "n/a");

function Stat({ label, value, detail }: { label: string; value: string | number; detail: string }) {
  return (
    <div className={`${card} p-4`}>
      <p className="text-xs font-semibold text-muted">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      <p className="mt-1 text-xs text-muted">{detail}</p>
    </div>
  );
}

async function Numbers({ searchParams }: Pick<PageProps<"/reporting">, "searchParams">) {
  const user = await requireUser();
  const days = readRange(first((await searchParams).days));
  const report = await getReport(db(), { userId: user.userId, locationId: user.locationId }, { days, timeZone: user.timezone });
  const { leads, opportunities, appointments } = report;
  const tallest = Math.max(1, ...report.leadsOverTime.map((entry) => entry.count));
  const closed = opportunities.won + opportunities.lost;
  const held = appointments.showed + appointments.noShow;
  const last = report.leadsOverTime.at(-1)!;
  const change = leads.previous ? Math.round(((leads.count - leads.previous) / leads.previous) * 100) : null;

  return (
    <div className="flex flex-col gap-4">
      <nav aria-label="Time range" className="flex flex-wrap gap-2">
        {REPORT_RANGES.map((range) => (
          <Link
            key={range}
            href={`/reporting?days=${range}`}
            aria-current={range === days ? "page" : undefined}
            className={`rounded-full px-3 py-1 text-xs font-semibold ${
              range === days ? "bg-accent text-on-accent" : "border border-line bg-background text-muted hover:text-foreground"
            }`}
          >
            Last {RANGE_LABEL[range]}
          </Link>
        ))}
      </nav>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat
          label="New leads"
          value={leads.count}
          detail={
            change === null
              ? `${leads.previous} in the ${RANGE_LABEL[days]} before`
              : `${change >= 0 ? "Up" : "Down"} ${Math.abs(change)}% from ${leads.previous} in the ${RANGE_LABEL[days]} before`
          }
        />
        <Stat
          label="Jobs won"
          value={money(opportunities.wonValue)}
          detail={`${opportunities.won} won, ${opportunities.lost} lost · close rate ${percent(opportunities.won, closed)}`}
        />
        <Stat
          label="Appointments"
          value={appointments.booked}
          detail={`${appointments.showed} showed, ${appointments.noShow} no-show · show rate ${percent(appointments.showed, held)}`}
        />
        <Stat label="Tasks completed" value={report.tasksCompleted} detail={`${opportunities.created} new opportunities in the same time`} />
      </div>

      <section className={card} aria-label="New leads over time">
        <h2 className="border-b border-line px-4 py-3 text-sm font-semibold">
          New leads per {report.bucket}
        </h2>
        <div className="p-4">
          <div className="flex items-stretch gap-2">
            <div className="flex w-6 flex-col justify-between text-right text-[11px] tabular-nums text-muted" aria-hidden>
              <span>{tallest}</span>
              <span>0</span>
            </div>
            <ol className="flex h-40 min-w-0 flex-1 items-end gap-[2px] border-b border-line">
              {report.leadsOverTime.map((entry) => {
                const label =
                  report.bucket === "day"
                    ? `${formatDay(entry.start)}: ${entry.count}`
                    : `Week of ${formatDay(entry.start)}: ${entry.count}`;
                return (
                  <li key={entry.start} title={label} className="group flex h-full min-w-0 flex-1 items-end">
                    <span className="sr-only">{label}</span>
                    <span
                      aria-hidden
                      className="w-full rounded-t bg-accent group-hover:opacity-70"
                      style={{ height: entry.count ? `max(3px, ${(entry.count / tallest) * 100}%)` : "0" }}
                    />
                  </li>
                );
              })}
            </ol>
          </div>
          <div className="ml-8 mt-1 flex justify-between text-[11px] text-muted">
            <span>{formatDay(report.leadsOverTime[0].start)}</span>
            <span>{formatDay(report.bucket === "day" ? last.start : addDays(last.start, 6))}</span>
          </div>
          <p className="ml-8 mt-2 text-xs text-muted">Hold the pointer over a bar for its number.</p>
        </div>
      </section>

      <section className={card} aria-label="Where leads came from">
        <h2 className="border-b border-line px-4 py-3 text-sm font-semibold">Where leads came from</h2>
        {report.sources.length ? (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[32rem] text-left text-sm">
              <thead className="text-xs text-muted">
                <tr>
                  <th className="px-4 py-2 font-semibold">Source</th>
                  <th className="px-4 py-2 text-right font-semibold">Leads</th>
                  <th className="px-4 py-2 text-right font-semibold">Opportunities</th>
                  <th className="px-4 py-2 text-right font-semibold">Won</th>
                  <th className="px-4 py-2 text-right font-semibold">Won value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {report.sources.map((row) => (
                  <tr key={row.source}>
                    <td className="max-w-64 break-words px-4 py-2">
                      {row.source}
                      <span className="mt-1 block h-1.5 rounded-full bg-surface" aria-hidden>
                        <span
                          className="block h-1.5 rounded-full bg-accent"
                          style={{ width: `${(row.leads / report.sources[0].leads) * 100}%` }}
                        />
                      </span>
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">{row.leads}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{row.opportunities}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{row.won}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{money(row.wonValue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="p-6 text-center text-sm text-muted">No new leads in this time.</p>
        )}
      </section>
    </div>
  );
}
