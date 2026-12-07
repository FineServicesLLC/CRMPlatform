import { randomBytes } from "node:crypto";
import type { PoolClient, QueryResultRow } from "pg";
import { isId, type Actor } from "./contacts";
import { sendFromSystem, type Channel, type Senders } from "./conversations";
import type { Db } from "./db";

/**
 * Payments: estimates and invoices.
 *
 * Both are the same kind of record: a customer, a list of lines, a discount,
 * sales tax and a total, shared with the customer by a hard-to-guess link.
 * An estimate is accepted or declined by the customer on that link; an
 * invoice is paid off by the payments recorded against it.
 *
 * Money is whole cents everywhere, so nothing is ever a fraction of a cent.
 */

export class InvoiceError extends Error {}

export type Kind = "estimate" | "invoice";
export type Status = "draft" | "sent" | "accepted" | "declined" | "paid" | "void";
export type Item = { description: string; quantity: number; unitCents: number };
export const METHODS = {
  check: "Check",
  cash: "Cash",
  card: "Card",
  bank: "Bank transfer",
  financing: "Financing",
  other: "Other",
} as const;
export type Method = keyof typeof METHODS;

/** `online` payments came through the card processor and can only be undone there. */
export type Payment = { id: string; amountCents: number; method: Method; reference: string | null; receivedOn: string; online: boolean };

export type InvoiceSummary = {
  id: string;
  kind: Kind;
  number: number;
  title: string;
  contactId: string;
  contactName: string | null;
  status: Status;
  totalCents: number;
  paidCents: number;
  dueDate: string | null;
  dateAdded: Date;
};

export type Invoice = InvoiceSummary & {
  slug: string;
  items: Item[];
  notes: string | null;
  discountCents: number;
  taxPercent: number;
  subtotalCents: number;
  taxCents: number;
  sentAt: Date | null;
  viewedAt: Date | null;
  answeredAt: Date | null;
  fromEstimate: string | null;
  payments: Payment[];
};

export const STATUS_LABEL: Record<Status, string> = {
  draft: "Draft",
  sent: "Sent",
  accepted: "Accepted",
  declined: "Declined",
  paid: "Paid",
  void: "Cancelled",
};

const MAX_CENTS = 100_000_000; // one million dollars, far above any real job
const MAX_ITEMS = 50;

// ------------------------------------------------------------------ money

/** "$1,250.50" -> 125050. Null when it is not an amount of money. */
export function parseMoney(raw: string): number | null {
  const typed = raw.replace(/[$,\s]/g, "");
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(typed)) return null;
  const [dollars, cents = ""] = typed.split(".");
  return Number(dollars) * 100 + Number(cents.padEnd(2, "0"));
}

export const formatCents = (cents: number) =>
  (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });

export const lineCents = (item: Item) => Math.round(item.quantity * item.unitCents);

/** Subtotal, then the discount, then sales tax on what is left. */
export function totals(items: Item[], discountCents: number, taxPercent: number) {
  const subtotalCents = items.reduce((sum, item) => sum + lineCents(item), 0);
  const afterDiscount = Math.max(0, subtotalCents - discountCents);
  const taxCents = Math.round((afterDiscount * taxPercent) / 100);
  return { subtotalCents, taxCents, totalCents: afterDiscount + taxCents };
}

const clip = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\r\n/g, "\n").trim().slice(0, max) : "");

function cleanItem(input: { description: string; quantity: string; price: string }): Item {
  const description = clip(input.description, 300);
  if (!description) throw new InvoiceError("Say what the line is for.");
  const typedQuantity = input.quantity.trim() || "1";
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(typedQuantity) || Number(typedQuantity) <= 0) {
    throw new InvoiceError("The quantity has to be a number above zero.");
  }
  const unitCents = parseMoney(input.price);
  if (unitCents === null) throw new InvoiceError("The price does not look right. Use a number like 1250 or 1,250.00.");
  const item = { description, quantity: Number(typedQuantity), unitCents };
  if (lineCents(item) > MAX_CENTS) throw new InvoiceError("That line is too large.");
  return item;
}

function readItems(raw: unknown): Item[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((entry) => ({
      description: String(entry?.description ?? ""),
      quantity: Number(entry?.quantity) || 0,
      unitCents: Math.round(Number(entry?.unit_cents)) || 0,
    }))
    .filter((item) => item.description);
}

const storeItems = (items: Item[]) =>
  JSON.stringify(items.map((item) => ({ description: item.description, quantity: item.quantity, unit_cents: item.unitCents })));

// ---------------------------------------------------------------- reading

const PAID = "coalesce((select sum(p.amount_cents) from payments p where p.invoice_id = i.id), 0)::int";
const SUMMARY = `i.id, i.kind, i.number, i.title, i.contact_id, k.name as contact_name, i.status, i.total_cents,
  ${PAID} as paid_cents, i.due_date::text as due_date, i.date_added`;
const FULL = `${SUMMARY}, i.slug, i.items, i.notes, i.discount_cents, i.tax_percent::float8 as tax_percent, i.subtotal_cents,
  i.tax_cents, i.sent_at, i.viewed_at, i.answered_at, i.from_estimate`;

const toSummary = (row: QueryResultRow): InvoiceSummary => ({
  id: row.id,
  kind: row.kind,
  number: row.number,
  title: row.title,
  contactId: row.contact_id,
  contactName: row.contact_name,
  status: row.status,
  totalCents: row.total_cents,
  paidCents: row.paid_cents,
  dueDate: row.due_date,
  dateAdded: row.date_added,
});

const toInvoice = (row: QueryResultRow, payments: Payment[]): Invoice => ({
  ...toSummary(row),
  slug: row.slug,
  items: readItems(row.items),
  notes: row.notes,
  discountCents: row.discount_cents,
  taxPercent: row.tax_percent,
  subtotalCents: row.subtotal_cents,
  taxCents: row.tax_cents,
  sentAt: row.sent_at,
  viewedAt: row.viewed_at,
  answeredAt: row.answered_at,
  fromEstimate: row.from_estimate,
  payments,
});

async function loadPayments(client: PoolClient, invoiceId: string): Promise<Payment[]> {
  const result = await client.query(
    `select id, amount_cents, method, reference, received_on::text as received_on, provider is not null as online
       from payments where invoice_id = $1 order by received_on, date_added`,
    [invoiceId],
  );
  return result.rows.map((row) => ({
    id: row.id,
    amountCents: row.amount_cents,
    online: row.online,
    method: row.method,
    reference: row.reference,
    receivedOn: row.received_on,
  }));
}

export async function listInvoices(db: Db, actor: Actor, kind: Kind): Promise<InvoiceSummary[]> {
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select ${SUMMARY} from invoices i join contacts k on k.id = i.contact_id
        where i.location_id = $1 and i.kind = $2 order by i.number desc limit 500`,
      [actor.locationId, kind],
    );
    return result.rows.map(toSummary);
  });
}

export async function listForContact(db: Db, actor: Actor, contactId: string): Promise<InvoiceSummary[]> {
  if (!isId(contactId)) return [];
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select ${SUMMARY} from invoices i join contacts k on k.id = i.contact_id
        where i.location_id = $1 and i.contact_id = $2 order by i.date_added desc`,
      [actor.locationId, contactId],
    );
    return result.rows.map(toSummary);
  });
}

export async function getInvoice(db: Db, actor: Actor, id: string): Promise<Invoice | null> {
  if (!isId(id)) return null;
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select ${FULL} from invoices i join contacts k on k.id = i.contact_id where i.id = $1 and i.location_id = $2`,
      [id, actor.locationId],
    );
    return result.rows[0] ? toInvoice(result.rows[0], await loadPayments(client, id)) : null;
  });
}

export type MoneySummary = { owedCents: number; owedCount: number; paidThisMonthCents: number; openEstimatesCents: number; openEstimates: number };

/** The numbers at the top of Payments. "This month" is the calendar month in the business's time zone. */
export async function getMoneySummary(db: Db, actor: Actor, timeZone: string, now: Date = new Date()): Promise<MoneySummary> {
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select
         coalesce(sum(greatest(i.total_cents - ${PAID}, 0)) filter (where i.kind = 'invoice' and i.status = 'sent'), 0)::int as owed_cents,
         count(*) filter (where i.kind = 'invoice' and i.status = 'sent')::int as owed_count,
         coalesce(sum(i.total_cents) filter (where i.kind = 'estimate' and i.status = 'sent'), 0)::int as open_estimates_cents,
         count(*) filter (where i.kind = 'estimate' and i.status = 'sent')::int as open_estimates,
         (select coalesce(sum(p.amount_cents), 0)::int from payments p where p.location_id = $1 and p.received_on >= date_trunc('month', $2::timestamptz at time zone $3)::date) as paid_month
       from invoices i where i.location_id = $1`,
      [actor.locationId, now, timeZone],
    );
    const row = result.rows[0];
    return {
      owedCents: row.owed_cents,
      owedCount: row.owed_count,
      paidThisMonthCents: row.paid_month,
      openEstimatesCents: row.open_estimates_cents,
      openEstimates: row.open_estimates,
    };
  });
}

// --------------------------------------------------------------- building

const newSlug = () => randomBytes(16).toString("hex").slice(0, 24);

async function insertInvoice(
  client: PoolClient,
  actor: Actor,
  values: { kind: Kind; contactId: string; title: string; items: Item[]; notes: string | null; discountCents: number; taxPercent: number; fromEstimate: string | null; opportunityId: string | null },
): Promise<string> {
  const sums = totals(values.items, values.discountCents, values.taxPercent);
  // The database hands out the number (a trigger), so the 0 below is only a placeholder.
  const result = await client.query(
    `insert into invoices
       (location_id, kind, number, contact_id, opportunity_id, from_estimate, title, items, notes, discount_cents,
        tax_percent, subtotal_cents, tax_cents, total_cents, slug, created_by)
     values ($1, $2, 0, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)
     returning id`,
    [
      actor.locationId, values.kind, values.contactId, values.opportunityId, values.fromEstimate, values.title,
      storeItems(values.items), values.notes, values.discountCents, values.taxPercent, sums.subtotalCents, sums.taxCents,
      sums.totalCents, newSlug(), actor.userId,
    ],
  );
  return result.rows[0].id as string;
}

export async function createInvoice(db: Db, actor: Actor, input: { kind: string; contactId: string; title: string }): Promise<string> {
  if (input.kind !== "estimate" && input.kind !== "invoice") throw new InvoiceError("Choose estimate or invoice.");
  if (!isId(input.contactId)) throw new InvoiceError("Pick the customer.");
  const title = clip(input.title, 150);
  if (!title) throw new InvoiceError("Say what the job is, like “Garage floor, 2 car”.");
  const kind = input.kind;
  return db.withUser(actor.userId, async (client) => {
    const seen = await client.query("select 1 from contacts where id = $1 and location_id = $2 and deleted_at is null", [
      input.contactId,
      actor.locationId,
    ]);
    if (!seen.rowCount) throw new InvoiceError("That customer was not found.");
    return insertInvoice(client, actor, {
      kind, contactId: input.contactId, title, items: [], notes: null, discountCents: 0, taxPercent: 0, fromEstimate: null, opportunityId: null,
    });
  });
}

type Editable = { id: string; kind: Kind; status: Status; items: Item[]; discountCents: number; taxPercent: number };

/** Loads a record for changing, locked, and refuses once the customer has answered or paid. */
async function forEdit(client: PoolClient, actor: Actor, id: string): Promise<Editable> {
  if (!isId(id)) throw new InvoiceError("That was not found.");
  const found = await client.query(
    `select id, kind, status, items, discount_cents, tax_percent::float8 as tax_percent
       from invoices where id = $1 and location_id = $2 for update`,
    [id, actor.locationId],
  );
  const row = found.rows[0];
  if (!row) throw new InvoiceError("That was not found.");
  if (row.status !== "draft" && row.status !== "sent") {
    throw new InvoiceError(`This ${row.kind} is ${STATUS_LABEL[row.status as Status].toLowerCase()}, so it can no longer be changed.`);
  }
  if (row.kind === "invoice") {
    const paid = await client.query("select 1 from payments where invoice_id = $1 limit 1", [id]);
    if (paid.rowCount) throw new InvoiceError("A payment has been recorded, so the invoice can no longer be changed.");
  }
  return { id: row.id, kind: row.kind, status: row.status, items: readItems(row.items), discountCents: row.discount_cents, taxPercent: row.tax_percent };
}

async function saveLines(client: PoolClient, current: Editable, items: Item[], discountCents: number, taxPercent: number) {
  const sums = totals(items, discountCents, taxPercent);
  if (sums.totalCents > MAX_CENTS) throw new InvoiceError("That total is too large.");
  await client.query(
    `update invoices set items = $2, discount_cents = $3, tax_percent = $4, subtotal_cents = $5, tax_cents = $6, total_cents = $7
      where id = $1`,
    [current.id, storeItems(items), discountCents, taxPercent, sums.subtotalCents, sums.taxCents, sums.totalCents],
  );
}

export async function addItem(db: Db, actor: Actor, id: string, input: { description: string; quantity: string; price: string }): Promise<void> {
  const item = cleanItem(input);
  await db.withUser(actor.userId, async (client) => {
    const current = await forEdit(client, actor, id);
    if (current.items.length >= MAX_ITEMS) throw new InvoiceError("That is the most lines one can hold.");
    await saveLines(client, current, [...current.items, item], current.discountCents, current.taxPercent);
  });
}

export async function removeItem(db: Db, actor: Actor, id: string, index: number): Promise<void> {
  await db.withUser(actor.userId, async (client) => {
    const current = await forEdit(client, actor, id);
    if (!Number.isInteger(index) || index < 0 || index >= current.items.length) return;
    await saveLines(client, current, current.items.filter((_, at) => at !== index), current.discountCents, current.taxPercent);
  });
}

export type DetailsInput = { title: string; notes: string; discount: string; taxPercent: string; dueDate: string };

export async function updateDetails(db: Db, actor: Actor, id: string, input: DetailsInput): Promise<void> {
  const title = clip(input.title, 150);
  if (!title) throw new InvoiceError("Say what the job is.");
  const discountCents = input.discount.trim() ? parseMoney(input.discount) : 0;
  if (discountCents === null) throw new InvoiceError("The discount does not look right. Use a dollar amount like 200.");
  const typedTax = input.taxPercent.replace(/[%\s]/g, "") || "0";
  if (!/^\d{1,2}(\.\d{1,3})?$/.test(typedTax)) throw new InvoiceError("The sales tax has to be a percent, like 10.25.");
  const dueDate = input.dueDate.trim() || null;
  if (dueDate && (!/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || Number.isNaN(Date.parse(dueDate)))) {
    throw new InvoiceError("That date does not look right.");
  }
  await db.withUser(actor.userId, async (client) => {
    const current = await forEdit(client, actor, id);
    const subtotal = totals(current.items, 0, 0).subtotalCents;
    if (discountCents > subtotal) throw new InvoiceError("The discount is more than the lines add up to.");
    await saveLines(client, current, current.items, discountCents, Number(typedTax));
    await client.query("update invoices set title = $2, notes = $3, due_date = $4 where id = $1", [
      id,
      title,
      clip(input.notes, 4000) || null,
      dueDate,
    ]);
  });
}

/** Cancels an estimate or invoice. The record and its link stay, marked cancelled. */
export async function voidInvoice(db: Db, actor: Actor, id: string): Promise<void> {
  if (!isId(id)) return;
  await db.withUser(actor.userId, async (client) => {
    const changed = await client.query(
      "update invoices set status = 'void' where id = $1 and location_id = $2 and status in ('draft', 'sent', 'accepted', 'declined')",
      [id, actor.locationId],
    );
    if (!changed.rowCount) throw new InvoiceError("A paid invoice cannot be cancelled. Remove its payments first.");
  });
}

export async function deleteInvoice(db: Db, actor: Actor, id: string): Promise<void> {
  if (!isId(id)) return;
  await db.withUser(actor.userId, async (client) => {
    const gone = await client.query("delete from invoices where id = $1 and location_id = $2", [id, actor.locationId]);
    if (!gone.rowCount) throw new InvoiceError("Only an admin can delete this.");
  });
}

/** Makes an invoice with the same customer, lines, discount and tax as an estimate. Returns its id. */
export async function invoiceFromEstimate(db: Db, actor: Actor, estimateId: string): Promise<string> {
  if (!isId(estimateId)) throw new InvoiceError("That estimate was not found.");
  return db.withUser(actor.userId, async (client) => {
    const found = await client.query(
      `select contact_id, opportunity_id, title, items, notes, discount_cents, tax_percent::float8 as tax_percent, status
         from invoices where id = $1 and location_id = $2 and kind = 'estimate'`,
      [estimateId, actor.locationId],
    );
    const row = found.rows[0];
    if (!row) throw new InvoiceError("That estimate was not found.");
    if (row.status === "void" || row.status === "declined") throw new InvoiceError("That estimate was declined or cancelled.");
    return insertInvoice(client, actor, {
      kind: "invoice",
      contactId: row.contact_id,
      opportunityId: row.opportunity_id,
      title: row.title,
      items: readItems(row.items),
      notes: row.notes,
      discountCents: row.discount_cents,
      taxPercent: row.tax_percent,
      fromEstimate: estimateId,
    });
  });
}

// ---------------------------------------------------------------- sending

async function requireReady(client: PoolClient, actor: Actor, id: string) {
  if (!isId(id)) throw new InvoiceError("That was not found.");
  const found = await client.query(
    "select kind, number, status, total_cents, slug, contact_id, title from invoices where id = $1 and location_id = $2 for update",
    [id, actor.locationId],
  );
  const row = found.rows[0];
  if (!row) throw new InvoiceError("That was not found.");
  if (row.status !== "draft" && row.status !== "sent") throw new InvoiceError("This can no longer be sent.");
  if (!row.total_cents) throw new InvoiceError("Add at least one line with a price first.");
  return row;
}

/** Marks it sent without sending anything, for when the link is shared some other way. */
export async function markSent(db: Db, actor: Actor, id: string): Promise<void> {
  await db.withUser(actor.userId, async (client) => {
    await requireReady(client, actor, id);
    await client.query("update invoices set status = 'sent', sent_at = coalesce(sent_at, now()) where id = $1", [id]);
  });
}

/** Texts or emails the customer their link. Throws with the reason when it did not go. */
export async function sendInvoice(
  db: Db,
  actor: Actor,
  id: string,
  channel: string,
  options: { senders?: Senders; siteBase?: string } = {},
): Promise<void> {
  if (channel !== "SMS" && channel !== "Email") throw new InvoiceError("Choose text or email.");
  const base = (options.siteBase ?? process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "");
  if (!base) throw new InvoiceError("The site address is not set, so there is no link to send.");
  const row = await db.withUser(actor.userId, (client) => requireReady(client, actor, id));
  const result = await db.asSystem(async (client) => {
    const who = await client.query(
      `select k.first_name, l.name as business from contacts k join locations l on l.id = k.location_id where k.id = $1`,
      [row.contact_id],
    );
    const hello = who.rows[0]?.first_name ? `Hi ${who.rows[0].first_name}, ` : "Hi, ";
    const business = (who.rows[0]?.business as string | undefined) ?? "us";
    const noun = row.kind === "estimate" ? "estimate" : "invoice";
    const link = `${base}/i/${row.slug}`;
    const line = `${hello}here is your ${noun} from ${business} for ${row.title} (${formatCents(row.total_cents)}).`;
    const ask = row.kind === "estimate" ? "You can look it over and accept it here:" : "You can see the details here:";
    const sent = await sendFromSystem(
      client,
      { locationId: actor.locationId, contactId: row.contact_id },
      channel === "SMS"
        ? { channel: channel as Channel, body: `${line} ${ask} ${link}` }
        : {
            channel: channel as Channel,
            subject: `${noun === "estimate" ? "Estimate" : "Invoice"} ${row.number} from ${business}`,
            body: `${line}\n\n${ask}\n${link}\n\nThank you,\n${business}`,
          },
      options.senders,
    );
    if (sent.startsWith("Sent")) {
      await client.query("update invoices set status = 'sent', sent_at = now() where id = $1", [id]);
    }
    return sent;
  });
  if (!result.startsWith("Sent")) throw new InvoiceError(`${result}.`);
}

// --------------------------------------------------------------- payments

export type PaymentInput = { amount: string; method: string; reference: string; receivedOn: string };

/** Records money received against an invoice. The invoice becomes paid once it is covered. */
export async function recordPayment(db: Db, actor: Actor, invoiceId: string, input: PaymentInput): Promise<void> {
  if (!isId(invoiceId)) throw new InvoiceError("That invoice was not found.");
  const amountCents = parseMoney(input.amount);
  if (!amountCents) throw new InvoiceError("Enter the amount received, like 500 or 1,250.00.");
  if (!Object.hasOwn(METHODS, input.method)) throw new InvoiceError("Choose how it was paid.");
  const receivedOn = input.receivedOn.trim();
  if (receivedOn && (!/^\d{4}-\d{2}-\d{2}$/.test(receivedOn) || Number.isNaN(Date.parse(receivedOn)))) {
    throw new InvoiceError("That date does not look right.");
  }
  await db.withUser(actor.userId, async (client) => {
    const found = await client.query(
      `select i.status, i.total_cents, ${PAID} as paid_cents from invoices i
        where i.id = $1 and i.location_id = $2 and i.kind = 'invoice' for update of i`,
      [invoiceId, actor.locationId],
    );
    const invoice = found.rows[0];
    if (!invoice) throw new InvoiceError("That invoice was not found.");
    if (invoice.status === "void") throw new InvoiceError("This invoice was cancelled.");
    const left = invoice.total_cents - invoice.paid_cents;
    if (left <= 0) throw new InvoiceError("This invoice is already paid in full.");
    if (amountCents > left) throw new InvoiceError(`Only ${formatCents(left)} is still owed on this invoice.`);
    await client.query(
      `insert into payments (location_id, invoice_id, amount_cents, method, reference, received_on, recorded_by)
       values ($1, $2, $3, $4, $5, coalesce($6::date, current_date), $7)`,
      [actor.locationId, invoiceId, amountCents, input.method, clip(input.reference, 120) || null, receivedOn || null, actor.userId],
    );
    await client.query("update invoices set status = $2, sent_at = coalesce(sent_at, now()) where id = $1", [
      invoiceId,
      amountCents === left ? "paid" : "sent",
    ]);
  });
}

/** Takes back a payment recorded by mistake. Admins only. */
export async function removePayment(db: Db, actor: Actor, paymentId: string): Promise<void> {
  if (!isId(paymentId)) return;
  await db.withUser(actor.userId, async (client) => {
    const online = await client.query("select 1 from payments where id = $1 and location_id = $2 and provider is not null", [paymentId, actor.locationId]);
    if (online.rowCount) throw new InvoiceError("This was paid by card online. To give the money back, refund it in your Stripe account.");
    const gone = await client.query("delete from payments where id = $1 and location_id = $2 returning invoice_id", [
      paymentId,
      actor.locationId,
    ]);
    if (!gone.rowCount) throw new InvoiceError("Only an admin can remove a payment.");
    await client.query("update invoices set status = 'sent' where id = $1 and status = 'paid'", [gone.rows[0].invoice_id]);
  });
}

// ------------------------------------------------------ the customer's link

export type PublicInvoice = Pick<
  Invoice,
  "kind" | "number" | "title" | "status" | "items" | "notes" | "discountCents" | "taxPercent" | "subtotalCents" | "taxCents" | "totalCents" | "paidCents" | "dueDate"
> & { slug: string; business: { name: string; phone: string | null; email: string | null }; customer: string | null; dateAdded: Date };

/** What the customer sees. A draft shows nothing. The first look at a sent one is noted. */
export async function getPublicInvoice(db: Db, slug: string, now: Date = new Date()): Promise<PublicInvoice | null> {
  if (!/^[a-z0-9]{16,40}$/.test(slug)) return null;
  return db.asSystem(async (client) => {
    const result = await client.query(
      `select ${FULL}, l.name as business_name, l.phone as business_phone, l.email::text as business_email
         from invoices i join contacts k on k.id = i.contact_id join locations l on l.id = i.location_id
        where i.slug = $1 and i.status <> 'draft'`,
      [slug],
    );
    const row = result.rows[0];
    if (!row) return null;
    if (!row.viewed_at && row.status === "sent") {
      await client.query("update invoices set viewed_at = $2 where id = $1 and viewed_at is null", [row.id, now]);
    }
    const full = toInvoice(row, []);
    return {
      slug,
      kind: full.kind,
      number: full.number,
      title: full.title,
      status: full.status,
      items: full.items,
      notes: full.notes,
      discountCents: full.discountCents,
      taxPercent: full.taxPercent,
      subtotalCents: full.subtotalCents,
      taxCents: full.taxCents,
      totalCents: full.totalCents,
      paidCents: full.paidCents,
      dueDate: full.dueDate,
      dateAdded: full.dateAdded,
      customer: full.contactName,
      business: { name: row.business_name, phone: row.business_phone, email: row.business_email },
    };
  });
}

/** The customer accepts or declines an estimate on their link. True when it was recorded. */
export async function answerEstimate(db: Db, slug: string, answer: string, now: Date = new Date()): Promise<boolean> {
  if (!/^[a-z0-9]{16,40}$/.test(slug) || (answer !== "accepted" && answer !== "declined")) return false;
  return db.asSystem(async (client) => {
    const changed = await client.query(
      `update invoices set status = $2, answered_at = $3, viewed_at = coalesce(viewed_at, $3)
        where slug = $1 and kind = 'estimate' and status = 'sent' returning location_id, contact_id, number`,
      [slug, answer, now],
    );
    const row = changed.rows[0];
    if (!row) return false;
    // Leave a trace on the contact so the team sees it without opening Payments.
    await client.query("insert into notes (location_id, contact_id, body) values ($1, $2, $3)", [
      row.location_id,
      row.contact_id,
      `Estimate ${row.number} was ${answer} by the customer on their link.`,
    ]);
    return true;
  });
}
