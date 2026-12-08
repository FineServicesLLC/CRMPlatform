import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { formatCents, getInvoice, lineCents, METHODS, STATUS_LABEL } from "@/lib/invoices";
import { channelsOn } from "@/lib/message-services";
import { requireUser } from "@/lib/session";
import { CopyLink } from "../../sites/copy-link";
import {
  addItemAction,
  deleteInvoiceAction,
  makeInvoiceAction,
  recordPaymentAction,
  removeItemAction,
  removePaymentAction,
  sendInvoiceAction,
  updateDetailsAction,
  voidInvoiceAction,
} from "../actions";

export const metadata: Metadata = { title: "Payments" };

export default function InvoicePage({ params }: PageProps<"/payments/[id]">) {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-muted">Loading…</p>}>
      <Shown params={params} />
    </Suspense>
  );
}

const card = "rounded-lg border border-line bg-background";
const inputClass =
  "h-10 w-full min-w-0 rounded-md border border-line bg-background px-3 text-sm text-foreground outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";
const labelClass = "flex min-w-0 flex-col gap-1 text-xs text-muted";

async function Shown({ params }: Pick<PageProps<"/payments/[id]">, "params">) {
  const user = await requireUser();
  const { id } = await params;
  const [invoice, channels] = await Promise.all([getInvoice(db(), user, id), channelsOn(db(), user.locationId)]);
  if (!invoice) notFound();
  const estimate = invoice.kind === "estimate";
  const noun = estimate ? "estimate" : "invoice";
  const Noun = estimate ? "Estimate" : "Invoice";
  const open = invoice.status === "draft" || invoice.status === "sent";
  const editable = open && invoice.payments.length === 0;
  const owed = Math.max(0, invoice.totalCents - invoice.paidCents);
  const admin = user.role === "admin";
  const back = `/payments?view=${estimate ? "estimates" : "invoices"}`;

  return (
    <>
      <header className="flex flex-wrap items-center gap-3 border-b border-line bg-background px-6 py-3">
        <Link href={back} className="text-sm text-muted hover:text-foreground">
          ‹ Payments
        </Link>
        <h1 className="text-lg font-semibold">
          {Noun} #{invoice.number}
        </h1>
        <span className="rounded-full bg-surface px-2.5 py-0.5 text-[11px] font-semibold text-muted">
          {!estimate && invoice.status === "sent" && invoice.paidCents > 0 ? "Part paid" : STATUS_LABEL[invoice.status]}
        </span>
      </header>
      <div className="grid flex-1 items-start gap-4 bg-surface p-4 md:p-6 xl:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <section className={card} aria-label="Lines">
            <div className="border-b border-line px-4 py-3">
              <h2 className="break-words text-base font-semibold">{invoice.title}</h2>
              <p className="text-xs text-muted">
                For{" "}
                <Link href={`/contacts/${invoice.contactId}`} className="text-accent hover:underline">
                  {invoice.contactName ?? "Customer"}
                </Link>
              </p>
            </div>
            {invoice.items.length ? (
              <ul className="divide-y divide-line text-sm">
                {invoice.items.map((item, index) => (
                  <li key={index} className="flex items-start gap-3 px-4 py-3">
                    <span className="min-w-0 flex-1 break-words">
                      {item.description}
                      {item.quantity !== 1 ? (
                        <span className="block text-xs text-muted">
                          {item.quantity} × {formatCents(item.unitCents)}
                        </span>
                      ) : null}
                    </span>
                    <span className="font-medium tabular-nums">{formatCents(lineCents(item))}</span>
                    {editable ? (
                      <form action={removeItemAction}>
                        <input type="hidden" name="id" value={invoice.id} />
                        <input type="hidden" name="index" value={index} />
                        <button type="submit" aria-label={`Remove ${item.description}`} className="text-xs text-muted hover:text-danger">
                          Remove
                        </button>
                      </form>
                    ) : null}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="p-6 text-center text-sm text-muted">No lines yet. Add what the customer is paying for.</p>
            )}
            <dl className="border-t border-line px-4 py-3 text-sm">
              {[
                ["Subtotal", formatCents(invoice.subtotalCents), true],
                ["Discount", `-${formatCents(invoice.discountCents)}`, invoice.discountCents > 0],
                [`Sales tax (${invoice.taxPercent}%)`, formatCents(invoice.taxCents), invoice.taxPercent > 0],
              ]
                .filter((row) => row[2])
                .map(([label, value]) => (
                  <div key={String(label)} className="flex justify-between py-0.5 text-muted">
                    <dt>{label}</dt>
                    <dd className="tabular-nums">{value}</dd>
                  </div>
                ))}
              <div className="flex justify-between pt-1 text-base font-semibold">
                <dt>Total</dt>
                <dd className="tabular-nums">{formatCents(invoice.totalCents)}</dd>
              </div>
              {!estimate && invoice.paidCents > 0 ? (
                <>
                  <div className="flex justify-between py-0.5 text-muted">
                    <dt>Paid</dt>
                    <dd className="tabular-nums">-{formatCents(invoice.paidCents)}</dd>
                  </div>
                  <div className="flex justify-between font-semibold">
                    <dt>Still owed</dt>
                    <dd className="tabular-nums">{formatCents(owed)}</dd>
                  </div>
                </>
              ) : null}
            </dl>
            {editable ? (
              <div className="border-t border-line p-4">
                <h3 className="mb-3 text-xs font-semibold text-muted">Add a line</h3>
                <ActionForm
                  action={addItemAction}
                  submitLabel="Add line"
                  className="grid grid-cols-1 items-end gap-3 md:grid-cols-[minmax(0,1fr)_6rem_9rem_auto]"
                >
                  <input type="hidden" name="id" value={invoice.id} />
                  <label className={labelClass}>
                    What it is
                    <input name="description" placeholder="Epoxy flake floor, 440 sq ft" autoComplete="off" className={inputClass} />
                  </label>
                  <label className={labelClass}>
                    How many
                    <input name="quantity" defaultValue="1" inputMode="decimal" autoComplete="off" className={inputClass} />
                  </label>
                  <label className={labelClass}>
                    Price each ($)
                    <input name="price" placeholder="3,200" inputMode="decimal" autoComplete="off" className={inputClass} />
                  </label>
                </ActionForm>
              </div>
            ) : null}
          </section>

          {editable ? (
            <section className={`${card} p-5`} aria-label="Details">
              <h2 className="mb-4 text-base font-semibold">Details</h2>
              <ActionForm action={updateDetailsAction} submitLabel="Save details" className="grid grid-cols-1 items-end gap-3 md:grid-cols-3">
                <input type="hidden" name="id" value={invoice.id} />
                <label className={`${labelClass} md:col-span-3`}>
                  What the job is
                  <input name="title" defaultValue={invoice.title} autoComplete="off" className={inputClass} />
                </label>
                <label className={labelClass}>
                  Discount ($)
                  <input
                    name="discount"
                    defaultValue={invoice.discountCents ? (invoice.discountCents / 100).toFixed(2) : ""}
                    inputMode="decimal"
                    autoComplete="off"
                    className={inputClass}
                  />
                </label>
                <label className={labelClass}>
                  Sales tax (%)
                  <input
                    name="taxPercent"
                    defaultValue={invoice.taxPercent ? String(invoice.taxPercent) : ""}
                    placeholder="0"
                    inputMode="decimal"
                    autoComplete="off"
                    className={inputClass}
                  />
                </label>
                <label className={labelClass}>
                  {estimate ? "Good until" : "Due by"}
                  <input type="date" name="dueDate" defaultValue={invoice.dueDate ?? ""} className={inputClass} />
                </label>
                <label className={`${labelClass} md:col-span-3`}>
                  Note to the customer (terms, what is included, financing)
                  <textarea name="notes" rows={3} defaultValue={invoice.notes ?? ""} className={`${inputClass} h-auto py-2`} />
                </label>
              </ActionForm>
            </section>
          ) : invoice.notes ? (
            <section className={`${card} p-5 text-sm`}>
              <h2 className="mb-2 text-xs font-semibold text-muted">Note to the customer</h2>
              <p className="whitespace-pre-wrap break-words">{invoice.notes}</p>
            </section>
          ) : null}

          {!estimate ? (
            <section className={card} aria-label="Payments received">
              <h2 className="border-b border-line px-4 py-3 text-sm font-semibold">Payments received</h2>
              {invoice.payments.length ? (
                <ul className="divide-y divide-line text-sm">
                  {invoice.payments.map((payment) => (
                    <li key={payment.id} className="flex flex-wrap items-center gap-x-3 px-4 py-3">
                      <span className="min-w-0 flex-1">
                        {METHODS[payment.method]}
                        {payment.reference ? ` · ${payment.reference}` : ""}
                        <span className="block text-xs text-muted">{payment.receivedOn}</span>
                      </span>
                      <span className="font-medium tabular-nums">{formatCents(payment.amountCents)}</span>
                      {payment.online ? (
                        <span className="text-xs text-muted">Refund in Stripe</span>
                      ) : admin ? (
                        <form action={removePaymentAction}>
                          <input type="hidden" name="paymentId" value={payment.id} />
                          <button type="submit" className="text-xs text-muted hover:text-danger">
                            Remove
                          </button>
                        </form>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="p-6 text-center text-sm text-muted">Nothing received yet.</p>
              )}
              {invoice.status !== "void" && owed > 0 && invoice.totalCents > 0 ? (
                <div className="border-t border-line p-4">
                  <h3 className="mb-3 text-xs font-semibold text-muted">Record a payment</h3>
                  <ActionForm
                    action={recordPaymentAction}
                    submitLabel="Record payment"
                    className="grid grid-cols-1 items-end gap-3 md:grid-cols-[8rem_9rem_minmax(0,1fr)_10rem_auto]"
                  >
                    <input type="hidden" name="id" value={invoice.id} />
                    <label className={labelClass}>
                      Amount ($)
                      <input name="amount" defaultValue={(owed / 100).toFixed(2)} inputMode="decimal" autoComplete="off" className={inputClass} />
                    </label>
                    <label className={labelClass}>
                      How
                      <select name="method" defaultValue="check" className={inputClass}>
                        {Object.entries(METHODS).map(([key, label]) => (
                          <option key={key} value={key}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className={labelClass}>
                      Check number or note
                      <input name="reference" autoComplete="off" className={inputClass} />
                    </label>
                    <label className={labelClass}>
                      Date (blank is today)
                      <input type="date" name="receivedOn" className={inputClass} />
                    </label>
                  </ActionForm>
                </div>
              ) : null}
            </section>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-4">
          <section className={`${card} p-5`} aria-label="Send to the customer">
            <h2 className="mb-3 text-base font-semibold">Send to the customer</h2>
            {invoice.status === "draft" ? (
              <p className="mb-3 text-xs text-muted">Still a draft: the customer&apos;s link shows nothing until you send it.</p>
            ) : (
              <>
                <CopyLink path={`/i/${invoice.slug}`} />
                <p className="mb-3 mt-2 text-xs text-muted">
                  {invoice.sentAt ? `Sent ${formatDateTime(invoice.sentAt, user.timezone)}. ` : ""}
                  {invoice.viewedAt ? `Customer opened it ${formatDateTime(invoice.viewedAt, user.timezone)}. ` : open ? "Not opened yet. " : ""}
                  {invoice.answeredAt ? `${STATUS_LABEL[invoice.status]} ${formatDateTime(invoice.answeredAt, user.timezone)}.` : ""}
                </p>
              </>
            )}
            {open ? (
              <ActionForm
                action={sendInvoiceAction}
                submitLabel={invoice.status === "draft" ? "Send" : "Send again"}
                className="flex flex-col items-start gap-3"
              >
                <input type="hidden" name="id" value={invoice.id} />
                <label className={`${labelClass} w-full`}>
                  How
                  <select name="channel" defaultValue={channels.sms ? "SMS" : channels.email ? "Email" : "link"} className={inputClass}>
                    {channels.sms ? <option value="SMS">Text the link</option> : null}
                    {channels.email ? <option value="Email">Email the link</option> : null}
                    <option value="link">Just give me the link, I&apos;ll send it myself</option>
                  </select>
                </label>
              </ActionForm>
            ) : null}
            {!channels.sms && !channels.email && open ? (
              <p className="mt-3 text-xs text-muted">
                To text or email it from here, connect texting or email in{" "}
                <Link href="/settings/integrations" className="text-accent underline">
                  Settings &gt; Integrations
                </Link>
                .
              </p>
            ) : null}
          </section>

          {estimate && invoice.status !== "void" && invoice.status !== "declined" && invoice.totalCents > 0 ? (
            <section className={`${card} p-5`} aria-label="Next step">
              <h2 className="mb-1 text-base font-semibold">Turn it into an invoice</h2>
              <p className="mb-3 text-xs text-muted">Makes an invoice with the same customer, lines and total.</p>
              <ActionForm action={makeInvoiceAction} submitLabel="Make invoice" className="flex flex-col items-start gap-3">
                <input type="hidden" name="id" value={invoice.id} />
              </ActionForm>
            </section>
          ) : null}

          {invoice.status !== "void" && invoice.status !== "paid" ? (
            <section className={`${card} p-5 text-sm`}>
              <details>
                <summary className="cursor-pointer text-muted">Cancel this {noun}</summary>
                <p className="my-3 text-muted">It stays on record, marked cancelled, and the customer&apos;s link says so.</p>
                <ActionForm action={voidInvoiceAction} submitLabel={`Cancel ${noun}`} className="flex flex-col items-start gap-3">
                  <input type="hidden" name="id" value={invoice.id} />
                </ActionForm>
              </details>
            </section>
          ) : null}
          {admin ? (
            <section className={`${card} p-5 text-sm`}>
              <details>
                <summary className="cursor-pointer text-muted">Delete this {noun}</summary>
                <p className="my-3 text-muted">
                  Removes it for good{estimate ? "" : ", along with the payments recorded on it"}. The customer&apos;s link stops working.
                </p>
                <ActionForm action={deleteInvoiceAction} submitLabel={`Delete ${noun}`} className="flex flex-col items-start gap-3">
                  <input type="hidden" name="id" value={invoice.id} />
                  <input type="hidden" name="kind" value={invoice.kind} />
                </ActionForm>
              </details>
            </section>
          ) : null}
        </div>
      </div>
    </>
  );
}
