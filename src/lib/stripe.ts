import { createHmac, timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";
import type { Actor } from "./contacts";
import type { Db } from "./db";

/**
 * Card payments through Stripe.
 *
 * The site has one Stripe platform key, set by the site owner in the host's
 * settings. Each business presses one button, answers Stripe's own sign-up
 * questions, and ends up with its own Stripe account. A customer who presses
 * Pay on an invoice pays that account directly: the money, the fees and the
 * Stripe dashboard all belong to the business, and this site takes no cut.
 */

export class StripeError extends Error {}

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;

const API = "https://api.stripe.com";
/** Stripe refuses card charges under 50 cents. */
export const SMALLEST_CHARGE_CENTS = 50;

type Env = Record<string, string | undefined>;
/** The site's Stripe key, from the host's settings. */
export const stripeKey = (env: Env = process.env) => env.STRIPE_SECRET_KEY?.trim() || null;
/** The signing key of the listener Stripe reports payments to. Optional. */
export const stripeWebhookSecret = (env: Env = process.env) => env.STRIPE_WEBHOOK_SECRET?.trim() || null;

const isId = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const isSlug = (value: string) => /^[a-z0-9]{16,40}$/.test(value);
const isSessionId = (value: string) => /^cs_[A-Za-z0-9_]{6,250}$/.test(value);

type Json = Record<string, unknown>;

async function call(
  fetcher: Fetcher,
  key: string,
  method: "GET" | "POST",
  path: string,
  options: { params?: Record<string, string>; account?: string } = {},
): Promise<Json> {
  const headers: Record<string, string> = { Authorization: `Bearer ${key}` };
  if (options.account) headers["Stripe-Account"] = options.account;
  let body: string | undefined;
  if (method === "POST") {
    headers["Content-Type"] = "application/x-www-form-urlencoded";
    body = new URLSearchParams(options.params ?? {}).toString();
  }
  const response = await fetcher(`${API}${path}`, { method, headers, body });
  let json: Json = {};
  try {
    json = (await response.json()) as Json;
  } catch {
    // Stripe always answers in JSON; anything else is treated as a failure below.
  }
  if (!response.ok) {
    const error = json.error as { message?: unknown } | undefined;
    const said = typeof error?.message === "string" ? error.message.slice(0, 300) : "";
    throw new StripeError(said ? `Stripe said: ${said}` : `Stripe did not accept that (${response.status}).`);
  }
  return json;
}

export type StripeAccount = { accountId: string; chargesEnabled: boolean; detailsSubmitted: boolean };

const toAccount = (row: { account_id: string; charges_enabled: boolean; details_submitted: boolean }): StripeAccount => ({
  accountId: row.account_id,
  chargesEnabled: row.charges_enabled,
  detailsSubmitted: row.details_submitted,
});

/** The business's Stripe account, if it has started connecting one. */
export async function getStripeAccount(db: Db, locationId: string): Promise<StripeAccount | null> {
  return db.asSystem(async (client) => {
    const row = await client.query("select account_id, charges_enabled, details_submitted from stripe_accounts where location_id = $1", [
      locationId,
    ]);
    return row.rows[0] ? toAccount(row.rows[0]) : null;
  });
}

async function requireAdmin(client: PoolClient, actor: Actor): Promise<void> {
  const row = await client.query("select 1 from location_users where location_id = $1 and user_id = $2 and role = 'admin'", [
    actor.locationId,
    actor.userId,
  ]);
  if (!row.rowCount) throw new StripeError("Only an admin can connect Stripe.");
}

/**
 * Starts (or carries on) connecting the business to Stripe and returns the
 * address of Stripe's own sign-up page to send the admin to.
 */
export async function startOnboarding(db: Db, actor: Actor, key: string, fetcher: Fetcher, siteBase: string): Promise<string> {
  const existing = await db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    const row = await client.query("select account_id from stripe_accounts where location_id = $1", [actor.locationId]);
    return (row.rows[0]?.account_id as string | undefined) ?? null;
  });
  let accountId = existing;
  if (!accountId) {
    // The business's own full Stripe account: it sees Stripe's dashboard,
    // pays Stripe's fees itself, and Stripe handles its sign-up questions.
    const made = await call(fetcher, key, "POST", "/v1/accounts", {
      params: {
        "controller[stripe_dashboard][type]": "full",
        "controller[fees][payer]": "account",
        "controller[losses][payments]": "stripe",
        "controller[requirement_collection]": "stripe",
        "metadata[location_id]": actor.locationId,
      },
    });
    if (typeof made.id !== "string" || !/^acct_[A-Za-z0-9]{6,60}$/.test(made.id)) throw new StripeError("Stripe did not create the account. Try again.");
    accountId = await db.asSystem(async (client) => {
      // Two presses at once: the first one saved wins.
      await client.query(
        "insert into stripe_accounts (location_id, account_id, connected_by) values ($1, $2, $3) on conflict (location_id) do nothing",
        [actor.locationId, made.id, actor.userId],
      );
      const row = await client.query("select account_id from stripe_accounts where location_id = $1", [actor.locationId]);
      return row.rows[0].account_id as string;
    });
  }
  const link = await call(fetcher, key, "POST", "/v1/account_links", {
    params: {
      account: accountId,
      refresh_url: `${siteBase}/api/stripe/start`,
      return_url: `${siteBase}/api/stripe/return`,
      type: "account_onboarding",
    },
  });
  if (typeof link.url !== "string" || !link.url.startsWith("https://")) throw new StripeError("Stripe did not give a sign-up page. Try again.");
  return link.url;
}

/** Asks Stripe whether the business's account can take payments yet, and saves the answer. */
export async function refreshAccount(db: Db, locationId: string, key: string, fetcher: Fetcher): Promise<StripeAccount | null> {
  const account = await getStripeAccount(db, locationId);
  if (!account) return null;
  const fresh = await call(fetcher, key, "GET", `/v1/accounts/${account.accountId}`);
  return saveAccountState(db, account.accountId, fresh);
}

async function saveAccountState(db: Db, accountId: string, fresh: Json): Promise<StripeAccount | null> {
  return db.asSystem(async (client) => {
    const row = await client.query(
      `update stripe_accounts set charges_enabled = $2, details_submitted = $3 where account_id = $1
       returning account_id, charges_enabled, details_submitted`,
      [accountId, fresh.charges_enabled === true, fresh.details_submitted === true],
    );
    return row.rows[0] ? toAccount(row.rows[0]) : null;
  });
}

/** Stops online payments here. The Stripe account itself stays with the business. */
export async function disconnectStripe(db: Db, actor: Actor): Promise<void> {
  await db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    await client.query("delete from stripe_accounts where location_id = $1", [actor.locationId]);
  });
}

type Payable = { id: string; number: number; title: string; owed: number; accountId: string | null; ready: boolean; status: string };

async function findPayable(client: PoolClient, slug: string): Promise<Payable | null> {
  const row = await client.query(
    `select i.id, i.number, i.title, i.status,
            i.total_cents - coalesce((select sum(p.amount_cents) from payments p where p.invoice_id = i.id), 0)::int as owed,
            s.account_id, coalesce(s.charges_enabled, false) as ready
       from invoices i left join stripe_accounts s on s.location_id = i.location_id
      where i.slug = $1 and i.kind = 'invoice'`,
    [slug],
  );
  const found = row.rows[0];
  return found
    ? { id: found.id, number: found.number, title: found.title, owed: found.owed, accountId: found.account_id, ready: found.ready, status: found.status }
    : null;
}

/** Whether the customer holding this link can pay by card right now. */
export async function canPayOnline(db: Db, slug: string, key: string | null = stripeKey()): Promise<boolean> {
  if (!key || !isSlug(slug)) return false;
  const invoice = await db.asSystem((client) => findPayable(client, slug));
  return Boolean(invoice && invoice.ready && invoice.status === "sent" && invoice.owed >= SMALLEST_CHARGE_CENTS);
}

/**
 * Makes Stripe's payment page for what is still owed on the invoice and
 * returns its address. The charge is made on the business's own account.
 */
export async function createCheckout(db: Db, slug: string, key: string, fetcher: Fetcher, siteBase: string): Promise<string> {
  if (!isSlug(slug)) throw new StripeError("That invoice was not found.");
  const invoice = await db.asSystem((client) => findPayable(client, slug));
  if (!invoice || invoice.status === "draft") throw new StripeError("That invoice was not found.");
  if (invoice.status === "void") throw new StripeError("This invoice was cancelled.");
  if (invoice.owed <= 0) throw new StripeError("This invoice is already paid in full.");
  if (!invoice.accountId || !invoice.ready) throw new StripeError("Paying by card is not set up for this invoice. Please call us.");
  if (invoice.owed < SMALLEST_CHARGE_CENTS) throw new StripeError("This amount is too small to pay by card. Please call us.");
  const session = await call(fetcher, key, "POST", "/v1/checkout/sessions", {
    account: invoice.accountId,
    params: {
      mode: "payment",
      "line_items[0][price_data][currency]": "usd",
      "line_items[0][price_data][product_data][name]": `Invoice #${invoice.number}: ${invoice.title}`.slice(0, 200),
      "line_items[0][price_data][unit_amount]": String(invoice.owed),
      "line_items[0][quantity]": "1",
      client_reference_id: invoice.id,
      "metadata[invoice_id]": invoice.id,
      success_url: `${siteBase}/i/${slug}?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${siteBase}/i/${slug}`,
    },
  });
  if (typeof session.url !== "string" || !session.url.startsWith("https://")) throw new StripeError("Stripe did not open the payment page. Try again.");
  return session.url;
}

/**
 * Writes down a finished Stripe payment, once. Believed only when the session
 * is paid, names the invoice, and came from that business's own Stripe account.
 */
async function recordSession(db: Db, accountId: string, session: Json): Promise<boolean> {
  const metadata = (session.metadata ?? {}) as Json;
  const invoiceId = typeof metadata.invoice_id === "string" ? metadata.invoice_id : "";
  const sessionId = typeof session.id === "string" ? session.id : "";
  const amount = session.amount_total;
  if (session.payment_status !== "paid" || session.currency !== "usd") return false;
  if (!isId(invoiceId) || !isSessionId(sessionId) || typeof amount !== "number" || !Number.isInteger(amount) || amount <= 0) return false;
  return db.asSystem(async (client) => {
    const found = await client.query(
      `select i.id, i.location_id, i.total_cents from invoices i join stripe_accounts s on s.location_id = i.location_id
        where i.id = $1 and s.account_id = $2 and i.kind = 'invoice' for update of i`,
      [invoiceId, accountId],
    );
    const invoice = found.rows[0];
    if (!invoice) return false;
    const added = await client.query(
      `insert into payments (location_id, invoice_id, amount_cents, method, reference, provider, provider_payment_id)
       values ($1, $2, $3, 'card', 'Paid online with Stripe', 'stripe', $4)
       on conflict (provider, provider_payment_id) do nothing returning id`,
      [invoice.location_id, invoice.id, amount, sessionId],
    );
    if (!added.rowCount) return true; // already written down
    const paid = await client.query("select coalesce(sum(amount_cents), 0)::int as cents from payments where invoice_id = $1", [invoice.id]);
    if (paid.rows[0].cents >= invoice.total_cents) {
      await client.query("update invoices set status = 'paid', sent_at = coalesce(sent_at, now()) where id = $1 and status <> 'paid'", [invoice.id]);
    }
    return true;
  });
}

/**
 * The customer came back from Stripe's payment page. Asks Stripe itself
 * whether that payment went through (the address bar is never trusted) and
 * records it. Works even when no listener is set up.
 */
export async function confirmCheckout(db: Db, slug: string, sessionId: string, key: string, fetcher: Fetcher): Promise<boolean> {
  if (!isSlug(slug) || !isSessionId(sessionId)) return false;
  const invoice = await db.asSystem((client) => findPayable(client, slug));
  if (!invoice?.accountId) return false;
  const session = await call(fetcher, key, "GET", `/v1/checkout/sessions/${sessionId}`, { account: invoice.accountId });
  const metadata = (session.metadata ?? {}) as Json;
  if (metadata.invoice_id !== invoice.id) return false;
  return recordSession(db, invoice.accountId, session);
}

/**
 * Checks Stripe's signature on a report: HMAC-SHA256 of "<time>.<body>" with
 * the listener's signing key, in hex, under "v1" in the Stripe-Signature
 * header. Reports older than five minutes are refused.
 */
export function stripeSignatureMatches(secret: string, header: string | null, rawBody: string, now: Date = new Date()): boolean {
  if (!secret || !header) return false;
  let timestamp = "";
  const signatures: string[] = [];
  for (const part of header.split(",")) {
    const at = part.indexOf("=");
    if (at < 0) continue;
    const name = part.slice(0, at).trim();
    const value = part.slice(at + 1).trim();
    if (name === "t") timestamp = value;
    else if (name === "v1") signatures.push(value);
  }
  if (!/^\d{1,12}$/.test(timestamp) || signatures.length === 0) return false;
  if (Math.abs(Math.floor(now.getTime() / 1000) - Number(timestamp)) > 300) return false;
  const expected = Buffer.from(createHmac("sha256", secret).update(`${timestamp}.${rawBody}`, "utf8").digest("hex"));
  return signatures.some((signature) => {
    const given = Buffer.from(signature);
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

/** Acts on a report from Stripe whose signature was already checked. */
export async function handleStripeEvent(db: Db, event: Json): Promise<void> {
  const account = typeof event.account === "string" ? event.account : "";
  const object = ((event.data as Json | undefined)?.object ?? {}) as Json;
  if (!account) return;
  if (event.type === "checkout.session.completed" || event.type === "checkout.session.async_payment_succeeded") {
    await recordSession(db, account, object);
  } else if (event.type === "account.updated") {
    await saveAccountState(db, account, object);
  }
}
