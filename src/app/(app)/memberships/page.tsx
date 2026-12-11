import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { listContactOptions } from "@/lib/contacts";
import { db } from "@/lib/db";
import { formatCents } from "@/lib/invoices";
import { EVERY, formatRenewal, listMemberships, listPlans, priceLabel, STATUS_LABEL, summarize, todayFor, type Membership } from "@/lib/memberships";
import { requireUser } from "@/lib/session";
import { createPlanAction, deletePlanAction, enrollAction, renewAction, setPlanActiveAction, setStatusAction, updatePlanAction } from "./actions";

export const metadata: Metadata = { title: "Memberships" };

export default function MembershipsPage({ searchParams }: PageProps<"/memberships">) {
  return (
    <>
      <header className="border-b border-line bg-background px-6 py-3">
        <h1 className="text-lg font-semibold">Memberships</h1>
      </header>
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
          <Shown searchParams={searchParams} />
        </Suspense>
      </div>
    </>
  );
}

const card = "rounded-lg border border-line bg-background";
const inputClass =
  "h-10 w-full min-w-0 rounded-md border border-line bg-background px-3 text-sm text-foreground outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";
const labelClass = "flex min-w-0 flex-col gap-1 text-xs text-muted";
const small = "h-9 rounded-md border border-line px-3 text-xs font-medium hover:border-accent hover:text-accent";

function due(member: Membership): { text: string; tone: string } {
  if (member.status !== "active") return { text: STATUS_LABEL[member.status], tone: "bg-surface text-muted" };
  if (member.dueIn < 0) return { text: `${-member.dueIn} ${member.dueIn === -1 ? "day" : "days"} overdue`, tone: "bg-surface text-danger" };
  if (member.dueIn === 0) return { text: "Renews today", tone: "bg-accent text-on-accent" };
  if (member.dueIn <= 30) return { text: `Renews in ${member.dueIn} ${member.dueIn === 1 ? "day" : "days"}`, tone: "bg-accent text-on-accent" };
  return { text: "Active", tone: "bg-surface text-muted" };
}

function PlanFields({ plan }: { plan?: { name: string; description: string | null; priceCents: number; every: string } }) {
  return (
    <>
      <label className={labelClass}>
        Plan name
        <input name="name" defaultValue={plan?.name ?? ""} placeholder="Yearly floor care" autoComplete="off" className={inputClass} />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className={labelClass}>
          Price ($)
          <input name="price" defaultValue={plan ? (plan.priceCents / 100).toFixed(2) : ""} placeholder="199" inputMode="decimal" autoComplete="off" className={inputClass} />
        </label>
        <label className={labelClass}>
          Renews every
          <select name="every" defaultValue={plan?.every ?? "year"} className={inputClass}>
            {Object.entries(EVERY).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className={labelClass}>
        What the customer gets (optional)
        <textarea name="description" rows={2} defaultValue={plan?.description ?? ""} placeholder="One deep clean and a top coat check each year" className={`${inputClass} h-auto py-2`} />
      </label>
    </>
  );
}

async function Shown({ searchParams }: Pick<PageProps<"/memberships">, "searchParams">) {
  const user = await requireUser();
  const asked = (await searchParams).contact;
  const today = todayFor(user.timezone);
  const [plans, members, contacts] = await Promise.all([listPlans(db(), user), listMemberships(db(), user, today), listContactOptions(db(), user)]);
  const admin = user.role === "admin";
  const totals = summarize(members);
  const selling = plans.filter((plan) => plan.active);

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
      <div className="flex min-w-0 flex-col gap-4">
        <dl className="grid grid-cols-2 gap-3 md:grid-cols-4">
          {[
            ["Active members", String(totals.active)],
            ["Worth per year", formatCents(totals.yearlyCents)],
            ["Renewing in 30 days", String(totals.dueSoon)],
            ["Overdue", String(totals.overdue)],
          ].map(([label, value]) => (
            <div key={label} className={`${card} p-4`}>
              <dt className="text-xs text-muted">{label}</dt>
              <dd className="text-2xl font-semibold">{value}</dd>
            </div>
          ))}
        </dl>

        <section className={card} aria-label="Members">
          <h2 className="border-b border-line px-4 py-3 text-sm font-semibold">Members</h2>
          {members.length ? (
            <ul className="divide-y divide-line text-sm">
              {members.map((member) => {
                const state = due(member);
                return (
                  <li key={member.id} className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <Link href={`/contacts/${member.contactId}`} className="min-w-[9rem] flex-1 break-words font-medium text-accent hover:underline">
                        {member.contactName ?? "Contact"}
                      </Link>
                      <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${state.tone}`}>{state.text}</span>
                    </div>
                    <p className="mt-0.5 text-xs text-muted">
                      {member.planName} · {priceLabel(member)} · {member.status === "active" ? `renews ${formatRenewal(member.renewsOn)}` : `was due ${formatRenewal(member.renewsOn)}`}
                      {member.lastInvoice ? (
                        <>
                          {" · "}
                          <Link href={`/payments/${member.lastInvoice}`} className="underline">
                            last invoice
                          </Link>
                        </>
                      ) : null}
                    </p>
                    {member.notes ? <p className="mt-1 break-words text-xs text-muted">{member.notes}</p> : null}
                    <div className="mt-2 flex flex-wrap gap-2">
                      {member.status === "active" ? (
                        <>
                          {member.priceCents > 0 ? (
                            <form action={renewAction}>
                              <input type="hidden" name="id" value={member.id} />
                              <input type="hidden" name="bill" value="true" />
                              <button type="submit" className="h-9 rounded-md bg-accent px-3 text-xs font-semibold text-on-accent">
                                Renew and write the invoice
                              </button>
                            </form>
                          ) : null}
                          <form action={renewAction}>
                            <input type="hidden" name="id" value={member.id} />
                            <button type="submit" className={small}>
                              {member.priceCents > 0 ? "Renew, no invoice" : "Renew"}
                            </button>
                          </form>
                        </>
                      ) : null}
                      {(member.status === "active" ? (["paused", "cancelled"] as const) : (["active"] as const)).map((status) => (
                        <form key={status} action={setStatusAction}>
                          <input type="hidden" name="id" value={member.id} />
                          <input type="hidden" name="status" value={status} />
                          <button type="submit" className={small}>
                            {status === "active" ? "Start again" : status === "paused" ? "Pause" : "Cancel"}
                          </button>
                        </form>
                      ))}
                      {member.status === "paused" ? (
                        <form action={setStatusAction}>
                          <input type="hidden" name="id" value={member.id} />
                          <input type="hidden" name="status" value="cancelled" />
                          <button type="submit" className={small}>
                            Cancel
                          </button>
                        </form>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="p-6 text-center text-sm text-muted">
              {plans.length ? "Nobody is on a plan yet. Sign up your first customer on this page." : "Make a plan first, then sign customers up to it."}
            </p>
          )}
        </section>
      </div>

      <aside className="flex min-w-0 flex-col gap-4">
        {selling.length ? (
          <section className={`${card} p-5`} aria-label="Sign up a customer">
            <h2 className="mb-3 text-base font-semibold">Sign up a customer</h2>
            <ActionForm action={enrollAction} submitLabel="Sign up" className="flex flex-col gap-3">
              <label className={labelClass}>
                Customer
                <select name="contactId" defaultValue={typeof asked === "string" ? asked : ""} className={inputClass}>
                  <option value="">Pick a contact</option>
                  {contacts.map((contact) => (
                    <option key={contact.id} value={contact.id}>
                      {contact.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className={labelClass}>
                Plan
                <select name="planId" className={inputClass}>
                  {selling.map((plan) => (
                    <option key={plan.id} value={plan.id}>
                      {plan.name} ({priceLabel(plan)})
                    </option>
                  ))}
                </select>
              </label>
              <label className={labelClass}>
                Starts (blank is today)
                <input type="date" name="startedOn" className={inputClass} />
              </label>
              <label className={labelClass}>
                Note (optional)
                <input name="notes" autoComplete="off" className={inputClass} />
              </label>
            </ActionForm>
          </section>
        ) : null}

        <section className={`${card} p-5`} aria-label="Plans">
          <h2 className="text-base font-semibold">Plans</h2>
          <p className="mb-3 mt-1 text-xs text-muted">
            Something you do for a customer again and again for a set price, like a yearly maintenance visit.
          </p>
          {plans.length ? (
            <ul className="mb-4 flex flex-col gap-2">
              {plans.map((plan) => (
                <li key={plan.id} className="rounded-md border border-line p-3 text-sm">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    <span className="min-w-0 break-words">{plan.name}</span>
                    {plan.active ? null : <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] font-semibold text-muted">Not sold now</span>}
                  </p>
                  <p className="text-xs text-muted">
                    {priceLabel(plan)} · {plan.members} {plan.members === 1 ? "member" : "members"}
                  </p>
                  {plan.description ? <p className="mt-1 break-words text-xs text-muted">{plan.description}</p> : null}
                  {admin ? (
                    <details className="mt-2">
                      <summary className="cursor-pointer text-xs text-muted">Change this plan</summary>
                      <ActionForm action={updatePlanAction} submitLabel="Save" className="mt-3 flex flex-col gap-3">
                        <input type="hidden" name="id" value={plan.id} />
                        <PlanFields plan={plan} />
                      </ActionForm>
                      <p className="mt-2 text-xs text-muted">A new price applies from each member&apos;s next renewal.</p>
                      <div className="mt-3 flex flex-wrap items-start gap-2">
                        <form action={setPlanActiveAction}>
                          <input type="hidden" name="id" value={plan.id} />
                          <input type="hidden" name="active" value={plan.active ? "false" : "true"} />
                          <button type="submit" className={small}>
                            {plan.active ? "Stop selling it" : "Sell it again"}
                          </button>
                        </form>
                        {plan.members === 0 ? (
                          <ActionForm action={deletePlanAction} submitLabel="Delete" className="flex flex-wrap items-center gap-2">
                            <input type="hidden" name="id" value={plan.id} />
                          </ActionForm>
                        ) : null}
                      </div>
                    </details>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}
          {admin ? (
            <details open={plans.length === 0}>
              <summary className="cursor-pointer text-sm font-medium text-accent">New plan</summary>
              <ActionForm action={createPlanAction} submitLabel="Add plan" className="mt-3 flex flex-col gap-3">
                <PlanFields />
              </ActionForm>
            </details>
          ) : plans.length ? null : (
            <p className="text-sm text-muted">An admin has not made any plans yet.</p>
          )}
        </section>
      </aside>
    </div>
  );
}
