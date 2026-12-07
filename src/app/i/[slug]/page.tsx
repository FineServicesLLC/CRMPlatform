import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { formatPhone } from "@/lib/contacts";
import { db } from "@/lib/db";
import { formatCents, getPublicInvoice, lineCents } from "@/lib/invoices";
import { AnswerForm } from "./answer-form";

// A customer's private link: nothing for search engines here.
export const metadata: Metadata = { title: "Your estimate or invoice", robots: { index: false, follow: false } };

/** Public: what the customer sees when they open the link they were sent. No sign-in. */
export default function PublicInvoicePage({ params }: PageProps<"/i/[slug]">) {
  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-5 py-8">
      <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
        <Shown params={params} />
      </Suspense>
    </main>
  );
}

const STATE: Record<string, string> = {
  accepted: "You accepted this estimate.",
  declined: "You declined this estimate.",
  paid: "Paid in full. Thank you!",
  void: "This was cancelled.",
};

async function Shown({ params }: Pick<PageProps<"/i/[slug]">, "params">) {
  await connection();
  const { slug } = await params;
  const invoice = await getPublicInvoice(db(), slug);
  if (!invoice) notFound();
  const estimate = invoice.kind === "estimate";
  const owed = Math.max(0, invoice.totalCents - invoice.paidCents);
  const { business } = invoice;

  return (
    <>
      <p className="text-sm font-semibold text-accent">{business.name}</p>
      <h1 className="mt-1 text-2xl font-semibold">
        {estimate ? "Estimate" : "Invoice"} #{invoice.number}
      </h1>
      <p className="mt-1 break-words text-base text-muted">
        {invoice.title}
        {invoice.customer ? ` · for ${invoice.customer}` : ""}
      </p>
      {STATE[invoice.status] ? (
        <p className="mt-4 rounded-lg border border-line bg-surface p-3 text-sm font-medium">{STATE[invoice.status]}</p>
      ) : null}

      <ul className="mt-6 divide-y divide-line border-y border-line text-sm">
        {invoice.items.map((item, index) => (
          <li key={index} className="flex items-start gap-3 py-3">
            <span className="min-w-0 flex-1 break-words">
              {item.description}
              {item.quantity !== 1 ? (
                <span className="block text-xs text-muted">
                  {item.quantity} × {formatCents(item.unitCents)}
                </span>
              ) : null}
            </span>
            <span className="font-medium tabular-nums">{formatCents(lineCents(item))}</span>
          </li>
        ))}
      </ul>
      <dl className="mt-3 text-sm">
        {invoice.discountCents > 0 || invoice.taxCents > 0 ? (
          <div className="flex justify-between py-0.5 text-muted">
            <dt>Subtotal</dt>
            <dd className="tabular-nums">{formatCents(invoice.subtotalCents)}</dd>
          </div>
        ) : null}
        {invoice.discountCents > 0 ? (
          <div className="flex justify-between py-0.5 text-muted">
            <dt>Discount</dt>
            <dd className="tabular-nums">-{formatCents(invoice.discountCents)}</dd>
          </div>
        ) : null}
        {invoice.taxCents > 0 ? (
          <div className="flex justify-between py-0.5 text-muted">
            <dt>Sales tax ({invoice.taxPercent}%)</dt>
            <dd className="tabular-nums">{formatCents(invoice.taxCents)}</dd>
          </div>
        ) : null}
        <div className="flex justify-between pt-1 text-lg font-semibold">
          <dt>Total</dt>
          <dd className="tabular-nums">{formatCents(invoice.totalCents)}</dd>
        </div>
        {!estimate && invoice.paidCents > 0 ? (
          <>
            <div className="flex justify-between py-0.5 text-muted">
              <dt>Paid</dt>
              <dd className="tabular-nums">-{formatCents(invoice.paidCents)}</dd>
            </div>
            <div className="flex justify-between text-lg font-semibold">
              <dt>Still owed</dt>
              <dd className="tabular-nums">{formatCents(owed)}</dd>
            </div>
          </>
        ) : null}
      </dl>
      {invoice.dueDate && invoice.status === "sent" ? (
        <p className="mt-2 text-sm text-muted">
          {estimate ? "Good until" : "Due by"} {invoice.dueDate}
        </p>
      ) : null}
      {invoice.notes ? <p className="mt-5 whitespace-pre-wrap break-words text-sm text-muted">{invoice.notes}</p> : null}

      {estimate && invoice.status === "sent" ? (
        <div className="mt-6">
          <AnswerForm slug={invoice.slug} business={business.name} />
        </div>
      ) : null}

      <p className="mt-8 border-t border-line pt-4 text-sm text-muted">
        Questions? {business.phone ? <>Call or text {business.name} at {formatPhone(business.phone)}. </> : null}
        {business.email ? <>Email {business.email}.</> : null}
        {!business.phone && !business.email ? <>Get in touch with {business.name}.</> : null}
      </p>
    </>
  );
}
