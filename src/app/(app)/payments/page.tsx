import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { listContactOptions } from "@/lib/contacts";
import { db } from "@/lib/db";
import { formatDate } from "@/lib/format";
import { formatCents, getMoneySummary, listInvoices, STATUS_LABEL, type InvoiceSummary } from "@/lib/invoices";
import { requireUser } from "@/lib/session";
import { createInvoiceAction } from "./actions";

export const metadata: Metadata = { title: "Payments" };

export default function PaymentsPage({ searchParams }: PageProps<"/payments">) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-muted">Loading…</p>}>
      <Shown searchParams={searchParams} />
    </Suspense>
  );
}

const card = "rounded-lg border border-line bg-background";
const inputClass =
  "h-10 w-full min-w-0 rounded-md border border-line bg-background px-3 text-sm text-foreground outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";
const labelClass = "flex min-w-0 flex-col gap-1 text-xs text-muted";

function badge(row: InvoiceSummary): { label: string; strong: boolean } {
  if (row.kind === "invoice" && row.status === "sent" && row.paidCents > 0) return { label: "Part paid", strong: false };
  return { label: STATUS_LABEL[row.status], strong: row.status === "paid" || row.status === "accepted" };
}

async function Shown({ searchParams }: Pick<PageProps<"/payments">, "searchParams">) {
  const user = await requireUser();
  const params = await searchParams;
  const kind = params.view === "estimates" ? "estimate" : "invoice";
  const picked = typeof params.contact === "string" ? params.contact : "";
  const [rows, money, contacts] = await Promise.all([
    listInvoices(db(), user, kind),
    getMoneySummary(db(), user, user.timezone),
    listContactOptions(db(), user),
  ]);
  const noun = kind === "estimate" ? "estimate" : "invoice";
  const tab = (view: string, label: string, on: boolean) => (
    <Link
      href={`/payments?view=${view}`}
      aria-current={on ? "page" : undefined}
      className={on ? "border-b-2 border-accent pb-3 font-medium text-accent" : "pb-3 text-muted hover:text-foreground"}
    >
      {label}
    </Link>
  );

  return (
    <>
      <header className="flex flex-wrap items-end gap-x-6 gap-y-2 border-b border-line bg-background px-6 pt-4">
        <h1 className="pb-3 text-lg font-semibold">Payments</h1>
        <div className="flex gap-5 text-sm">
          {tab("invoices", "Invoices", kind === "invoice")}
          {tab("estimates", "Estimates", kind === "estimate")}
        </div>
      </header>
      <div className="flex flex-1 flex-col gap-4 bg-surface p-4 md:p-6">
        <dl className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          {[
            ["Owed to you", formatCents(money.owedCents), `${money.owedCount} unpaid ${money.owedCount === 1 ? "invoice" : "invoices"}`],
            ["Received this month", formatCents(money.paidThisMonthCents), "payments recorded"],
            ["Estimates out", formatCents(money.openEstimatesCents), `${money.openEstimates} waiting on an answer`],
          ].map(([label, value, detail]) => (
            <div key={label} className={`${card} p-4`}>
              <dt className="text-xs text-muted">{label}</dt>
              <dd className="text-2xl font-semibold">{value}</dd>
              <dd className="text-xs text-muted">{detail}</dd>
            </div>
          ))}
        </dl>
        <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
          <section className={card} aria-label={kind === "estimate" ? "Estimates" : "Invoices"}>
            {rows.length ? (
              <ul className="divide-y divide-line">
                {rows.map((row) => {
                  const state = badge(row);
                  return (
                    <li key={row.id}>
                      <Link href={`/payments/${row.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 p-4 hover:bg-surface">
                        <span className="min-w-0 flex-1">
                          <span className="block break-words text-sm font-semibold">
                            #{row.number} · {row.contactName ?? "Customer"}
                          </span>
                          <span className="block break-words text-xs text-muted">
                            {row.title} · {formatDate(row.dateAdded, user.timezone)}
                          </span>
                        </span>
                        <span className="text-sm font-semibold tabular-nums">{formatCents(row.totalCents)}</span>
                        <span
                          className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${state.strong ? "bg-accent text-on-accent" : "bg-surface text-muted"}`}
                        >
                          {state.label}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="p-10 text-center text-sm text-muted">
                {kind === "estimate"
                  ? "No estimates yet. Write one, send the customer a link, and they can accept it from their phone."
                  : "No invoices yet. Write one, send the customer a link, and record the payments as they come in."}
              </p>
            )}
          </section>
          <section className={`${card} p-5`}>
            <h2 className="mb-4 text-base font-semibold">New {noun}</h2>
            <ActionForm action={createInvoiceAction} submitLabel={`Start ${noun}`} className="flex flex-col gap-3">
              <input type="hidden" name="kind" value={kind} />
              <label className={labelClass}>
                Customer
                <select name="contactId" defaultValue={picked} className={inputClass}>
                  <option value="">Pick a contact</option>
                  {contacts.map((contact) => (
                    <option key={contact.id} value={contact.id}>
                      {contact.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className={labelClass}>
                What the job is
                <input name="title" placeholder="Garage floor, 2 car, flake" autoComplete="off" className={inputClass} />
              </label>
            </ActionForm>
          </section>
        </div>
      </div>
    </>
  );
}
