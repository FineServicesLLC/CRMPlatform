import Stripe from "stripe";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createContact, type Actor } from "../src/lib/contacts";
import { createDb, type Db } from "../src/lib/db";
import * as inv from "../src/lib/invoices";
import * as stripe from "../src/lib/stripe";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

let test: TestDb;
let db: Db;
let s: Seed;
let owner: Actor;
let rep: Actor;
let outsider: Actor;
let ada: string;

const KEY = ["sk", "test", "platform"].join("_");
const SITE = "https://crm.example.test";
const ACCOUNT_A = "acct_1AAAAAAAAAAAAAAA";
const ACCOUNT_B = "acct_1BBBBBBBBBBBBBBB";

type Call = { method: string; path: string; account: string | null; auth: string | null; params: Record<string, string> };
let calls: Call[] = [];
let answers: Record<string, (call: Call) => { status?: number; body: unknown }> = {};

const fetcher: stripe.Fetcher = async (url, init) => {
  const headers = new Headers(init?.headers);
  const call: Call = {
    method: init?.method ?? "GET",
    path: new URL(url).pathname,
    account: headers.get("Stripe-Account"),
    auth: headers.get("Authorization"),
    params: Object.fromEntries(new URLSearchParams(typeof init?.body === "string" ? init.body : "")),
  };
  calls.push(call);
  const key = `${call.method} ${call.path}`;
  const match = Object.keys(answers).find((pattern) => key === pattern || (pattern.endsWith("*") && key.startsWith(pattern.slice(0, -1))));
  if (!match) throw new Error(`unexpected Stripe call: ${key}`);
  const { status = 200, body } = answers[match](call);
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
};

async function sentInvoice(actor: Actor, contact: string, price: string): Promise<{ id: string; slug: string }> {
  const id = await inv.createInvoice(db, actor, { kind: "invoice", contactId: contact, title: "Garage floor" });
  await inv.addItem(db, actor, id, { description: "Epoxy floor", quantity: "1", price });
  await inv.markSent(db, actor, id);
  const made = await db.asSystem((client) => client.query("select slug from invoices where id = $1", [id]));
  return { id, slug: made.rows[0].slug };
}

const session = (id: string, invoiceId: string, cents: number, more: Record<string, unknown> = {}) => ({
  id,
  object: "checkout.session",
  payment_status: "paid",
  currency: "usd",
  amount_total: cents,
  client_reference_id: invoiceId,
  metadata: { invoice_id: invoiceId },
  ...more,
});

beforeAll(async () => {
  test = await createTestDb();
  s = await seed(test);
  db = createDb(test.url);
  owner = { userId: s.owner, locationId: s.locationA };
  rep = { userId: s.rep, locationId: s.locationA };
  outsider = { userId: s.outsider, locationId: s.locationB };
  ada = await createContact(db, owner, { firstName: "Ada", lastName: "Lovelace", email: "ada@example.test", phone: "3125550100" });
});

beforeEach(() => {
  calls = [];
  answers = {};
});

afterAll(async () => {
  await db.end();
  await test.close();
});

describe("connecting Stripe", () => {
  it("is for admins only", async () => {
    await expect(stripe.startOnboarding(db, rep, KEY, fetcher, SITE)).rejects.toThrow(/Only an admin/);
    expect(calls).toHaveLength(0);
  });

  it("makes the business its own full Stripe account, once, and hands back Stripe's sign-up page", async () => {
    answers["POST /v1/accounts"] = () => ({ body: { id: ACCOUNT_A, charges_enabled: false, details_submitted: false } });
    answers["POST /v1/account_links"] = () => ({ body: { url: "https://connect.stripe.com/setup/s/abc" } });
    expect(await stripe.startOnboarding(db, owner, KEY, fetcher, SITE)).toBe("https://connect.stripe.com/setup/s/abc");
    expect(calls[0].auth).toBe(`Bearer ${KEY}`);
    expect(calls[0].params).toMatchObject({
      "controller[stripe_dashboard][type]": "full",
      "controller[fees][payer]": "account",
      "controller[losses][payments]": "stripe",
      "controller[requirement_collection]": "stripe",
    });
    expect(calls[1].params).toEqual({
      account: ACCOUNT_A,
      refresh_url: `${SITE}/api/stripe/start`,
      return_url: `${SITE}/api/stripe/return`,
      type: "account_onboarding",
    });
    expect(await stripe.getStripeAccount(db, s.locationA)).toEqual({ accountId: ACCOUNT_A, chargesEnabled: false, detailsSubmitted: false });

    // Pressing again carries on with the same account instead of making a second one.
    calls = [];
    await stripe.startOnboarding(db, owner, KEY, fetcher, SITE);
    expect(calls.map((call) => call.path)).toEqual(["/v1/account_links"]);
  });

  it("shows what Stripe said when Stripe refuses", async () => {
    answers["POST /v1/accounts"] = () => ({ status: 400, body: { error: { message: "You must enable Connect first." } } });
    await expect(stripe.startOnboarding(db, outsider, KEY, fetcher, SITE)).rejects.toThrow("Stripe said: You must enable Connect first.");
    expect(await stripe.getStripeAccount(db, s.locationB)).toBeNull();
  });

  it("is ready only once Stripe says the account can take payments", async () => {
    const { slug } = await sentInvoice(owner, ada, "100");
    expect(await stripe.canPayOnline(db, slug, KEY)).toBe(false);
    answers[`GET /v1/accounts/${ACCOUNT_A}`] = () => ({ body: { id: ACCOUNT_A, charges_enabled: true, details_submitted: true } });
    expect(await stripe.refreshAccount(db, s.locationA, KEY, fetcher)).toEqual({ accountId: ACCOUNT_A, chargesEnabled: true, detailsSubmitted: true });
    expect(await stripe.canPayOnline(db, slug, KEY)).toBe(true);
    expect(await stripe.canPayOnline(db, slug, null)).toBe(false);
  });

  it("keeps the account out of reach of signed-in users", async () => {
    await expect(db.withUser(owner.userId, (client) => client.query("select * from stripe_accounts"))).rejects.toThrow(/permission denied/);
  });
});

describe("paying an invoice by card", () => {
  it("opens Stripe's payment page for what is still owed, on the business's own account", async () => {
    const { id, slug } = await sentInvoice(owner, ada, "3,200");
    await inv.recordPayment(db, owner, id, { amount: "1200", method: "check", reference: "", receivedOn: "" });
    answers["POST /v1/checkout/sessions"] = () => ({ body: { id: "cs_test_open1", url: "https://checkout.stripe.com/c/pay/cs_test_open1" } });
    expect(await stripe.createCheckout(db, slug, KEY, fetcher, SITE)).toBe("https://checkout.stripe.com/c/pay/cs_test_open1");
    expect(calls[0].account).toBe(ACCOUNT_A);
    expect(calls[0].params).toMatchObject({
      mode: "payment",
      "line_items[0][price_data][currency]": "usd",
      "line_items[0][price_data][unit_amount]": "200000",
      "line_items[0][quantity]": "1",
      "metadata[invoice_id]": id,
      success_url: `${SITE}/i/${slug}?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${SITE}/i/${slug}`,
    });
    expect(Object.keys(calls[0].params).some((name) => name.includes("application_fee"))).toBe(false);
  });

  it("refuses when there is nothing to pay or no way to pay", async () => {
    const paid = await sentInvoice(owner, ada, "50");
    await inv.recordPayment(db, owner, paid.id, { amount: "50", method: "cash", reference: "", receivedOn: "" });
    await expect(stripe.createCheckout(db, paid.slug, KEY, fetcher, SITE)).rejects.toThrow(/already paid/);
    const cancelled = await sentInvoice(owner, ada, "50");
    await inv.voidInvoice(db, owner, cancelled.id);
    await expect(stripe.createCheckout(db, cancelled.slug, KEY, fetcher, SITE)).rejects.toThrow(/cancelled/);
    const tiny = await sentInvoice(owner, ada, "0.25");
    await expect(stripe.createCheckout(db, tiny.slug, KEY, fetcher, SITE)).rejects.toThrow(/too small/);
    const olive = await createContact(db, outsider, { firstName: "Olive", phone: "3125550199" });
    const noStripe = await sentInvoice(outsider, olive, "50");
    await expect(stripe.createCheckout(db, noStripe.slug, KEY, fetcher, SITE)).rejects.toThrow(/not set up/);
    await expect(stripe.createCheckout(db, "nosuchinvoice0000000", KEY, fetcher, SITE)).rejects.toThrow(/not found/);
    expect(calls).toHaveLength(0);
  });

  it("marks the invoice paid when the customer comes back, asking Stripe and never trusting the address bar", async () => {
    const { id, slug } = await sentInvoice(owner, ada, "800");
    answers["GET /v1/checkout/sessions/*"] = () => ({ body: session("cs_test_back1", id, 80000) });
    expect(await stripe.confirmCheckout(db, slug, "cs_test_back1", KEY, fetcher)).toBe(true);
    expect(calls[0].account).toBe(ACCOUNT_A);
    const invoice = await inv.getInvoice(db, owner, id);
    expect(invoice?.status).toBe("paid");
    expect(invoice?.payments).toMatchObject([{ amountCents: 80000, method: "card", reference: "Paid online with Stripe" }]);

    // Coming back twice, or the listener hearing about it too, never counts it twice.
    expect(await stripe.confirmCheckout(db, slug, "cs_test_back1", KEY, fetcher)).toBe(true);
    await stripe.handleStripeEvent(db, { type: "checkout.session.completed", account: ACCOUNT_A, data: { object: session("cs_test_back1", id, 80000) } });
    expect((await inv.getInvoice(db, owner, id))?.payments).toHaveLength(1);
  });

  it("does not count a payment that is unpaid, for another invoice, or made up", async () => {
    const { id, slug } = await sentInvoice(owner, ada, "300");
    const other = await sentInvoice(owner, ada, "300");
    answers["GET /v1/checkout/sessions/*"] = () => ({ body: session("cs_test_unpaid", id, 30000, { payment_status: "unpaid" }) });
    expect(await stripe.confirmCheckout(db, slug, "cs_test_unpaid", KEY, fetcher)).toBe(false);
    answers["GET /v1/checkout/sessions/*"] = () => ({ body: session("cs_test_other", other.id, 30000) });
    expect(await stripe.confirmCheckout(db, slug, "cs_test_other", KEY, fetcher)).toBe(false);
    answers["GET /v1/checkout/sessions/*"] = () => ({ status: 404, body: { error: { message: "No such checkout.session" } } });
    await expect(stripe.confirmCheckout(db, slug, "cs_test_fake", KEY, fetcher)).rejects.toThrow(/No such/);
    calls = [];
    expect(await stripe.confirmCheckout(db, slug, "../../v1/accounts", KEY, fetcher)).toBe(false);
    expect(calls).toHaveLength(0);
    expect((await inv.getInvoice(db, owner, id))?.status).toBe("sent");
    expect((await inv.getInvoice(db, owner, other.id))?.payments).toHaveLength(0);
  });

  it("only believes a report about an invoice from that business's own Stripe account", async () => {
    const { id } = await sentInvoice(owner, ada, "450");
    await stripe.handleStripeEvent(db, { type: "checkout.session.completed", account: ACCOUNT_B, data: { object: session("cs_test_wrong", id, 45000) } });
    await stripe.handleStripeEvent(db, { type: "checkout.session.completed", data: { object: session("cs_test_noacct", id, 45000) } });
    expect((await inv.getInvoice(db, owner, id))?.payments).toHaveLength(0);
    // A bank payment that clears days later arrives as its own report.
    await stripe.handleStripeEvent(db, { type: "checkout.session.completed", account: ACCOUNT_A, data: { object: session("cs_test_bank", id, 45000, { payment_status: "unpaid" }) } });
    expect((await inv.getInvoice(db, owner, id))?.status).toBe("sent");
    await stripe.handleStripeEvent(db, { type: "checkout.session.async_payment_succeeded", account: ACCOUNT_A, data: { object: session("cs_test_bank", id, 45000) } });
    expect((await inv.getInvoice(db, owner, id))?.status).toBe("paid");
  });

  it("leaves a part payment owing, and a card payment can only be undone in Stripe", async () => {
    const { id } = await sentInvoice(owner, ada, "1000");
    await stripe.handleStripeEvent(db, { type: "checkout.session.completed", account: ACCOUNT_A, data: { object: session("cs_test_part", id, 40000) } });
    const invoice = await inv.getInvoice(db, owner, id);
    expect(invoice?.status).toBe("sent");
    expect(invoice?.paidCents).toBe(40000);
    await expect(inv.removePayment(db, owner, invoice!.payments[0].id)).rejects.toThrow(/refund it in your Stripe account/);
  });

  it("follows Stripe when the account stops or starts taking payments, and disconnects", async () => {
    await stripe.handleStripeEvent(db, { type: "account.updated", account: ACCOUNT_A, data: { object: { id: ACCOUNT_A, charges_enabled: false, details_submitted: true } } });
    expect((await stripe.getStripeAccount(db, s.locationA))?.chargesEnabled).toBe(false);
    await stripe.handleStripeEvent(db, { type: "account.updated", account: ACCOUNT_A, data: { object: { id: ACCOUNT_A, charges_enabled: true, details_submitted: true } } });
    expect((await stripe.getStripeAccount(db, s.locationA))?.chargesEnabled).toBe(true);
    await expect(stripe.disconnectStripe(db, rep)).rejects.toThrow(/Only an admin/);
    await stripe.disconnectStripe(db, owner);
    expect(await stripe.getStripeAccount(db, s.locationA)).toBeNull();
  });
});

describe("Stripe's signature", () => {
  const secret = ["whsec", "x".repeat(24)].join("_");
  const payload = JSON.stringify({ id: "evt_1", type: "checkout.session.completed", account: ACCOUNT_A });
  const now = new Date("2026-12-07T18:00:00Z");
  const timestamp = Math.floor(now.getTime() / 1000);
  // Signed by Stripe's own library, so our check is held to their scheme, not our reading of it.
  const header = Stripe.webhooks.generateTestHeaderString({ payload, secret, timestamp });

  it("accepts what Stripe's own library signs", () => {
    expect(stripe.stripeSignatureMatches(secret, header, payload, now)).toBe(true);
    expect(stripe.stripeSignatureMatches(secret, `v0=junk,${header},v1=${"0".repeat(64)}`, payload, now)).toBe(true);
  });

  it("refuses a changed body, a wrong key, an old report and a missing header", () => {
    expect(stripe.stripeSignatureMatches(secret, header, payload.replace("evt_1", "evt_2"), now)).toBe(false);
    expect(stripe.stripeSignatureMatches(`${secret}y`, header, payload, now)).toBe(false);
    expect(stripe.stripeSignatureMatches(secret, header, payload, new Date(now.getTime() + 6 * 60 * 1000))).toBe(false);
    expect(stripe.stripeSignatureMatches(secret, header, payload, new Date(now.getTime() + 4 * 60 * 1000))).toBe(true);
    expect(stripe.stripeSignatureMatches(secret, null, payload, now)).toBe(false);
    expect(stripe.stripeSignatureMatches(secret, "t=,v1=", payload, now)).toBe(false);
    expect(stripe.stripeSignatureMatches("", header, payload, now)).toBe(false);
  });

  it("agrees with Stripe's library on which reports are genuine", () => {
    const check = (body: string, head: string) => {
      try {
        Stripe.webhooks.constructEvent(body, head, secret, 300, undefined, timestamp * 1000);
        return true;
      } catch {
        return false;
      }
    };
    for (const [body, head] of [
      [payload, header],
      [`${payload} `, header],
      [payload, header.replace(/v1=./, "v1=0")],
    ] as const) {
      expect(stripe.stripeSignatureMatches(secret, head, body, now)).toBe(check(body, head));
    }
  });
});
