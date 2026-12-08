import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createContact, listNotes, setDnd, type Actor } from "../src/lib/contacts";
import type { Sender, Senders } from "../src/lib/conversations";
import { createDb, type Db } from "../src/lib/db";
import * as inv from "../src/lib/invoices";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

let test: TestDb;
let db: Db;
let s: Seed;
let owner: Actor;
let rep: Actor;
let outsider: Actor;
let ada: string;
let theirs: string;

type Sent = { to: string; from: string; subject: string | null; body: string };
let outbox: Sent[] = [];
const fake = (provider: string, from: string): Sender => ({
  provider,
  from,
  send: async (message) => {
    outbox.push(message);
    return { id: `${provider}-${outbox.length}` };
  },
});
const senders: Senders = { SMS: fake("faketext", "+13125550999"), Email: fake("fakemail", "office@a.test") };
const SITE = "https://crm.example.test";

beforeAll(async () => {
  test = await createTestDb();
  s = await seed(test);
  db = createDb(test.url);
  owner = { userId: s.owner, locationId: s.locationA };
  rep = { userId: s.rep, locationId: s.locationA };
  outsider = { userId: s.outsider, locationId: s.locationB };
  ada = await createContact(db, owner, { firstName: "Ada", lastName: "Lovelace", email: "ada@example.test", phone: "3125550100" });
  theirs = await createContact(db, outsider, { firstName: "Olive", phone: "3125550199" });
});

beforeEach(() => {
  outbox = [];
});

afterAll(async () => {
  await db.end();
  await test.close();
});

describe("money", () => {
  it("reads what people type as whole cents", () => {
    expect(inv.parseMoney("$1,250.50")).toBe(125050);
    expect(inv.parseMoney("3200")).toBe(320000);
    expect(inv.parseMoney("0.5")).toBe(50);
    expect(inv.parseMoney("19.99")).toBe(1999);
    for (const bad of ["", "abc", "-5", "1.999", "1e5", "12..3"]) expect([bad, inv.parseMoney(bad)]).toEqual([bad, null]);
    expect(inv.formatCents(125050)).toBe("$1,250.50");
  });

  it("takes the discount off before sales tax, and rounds to the cent", () => {
    const items = [
      { description: "Floor", quantity: 440, unitCents: 725 },
      { description: "Crack repair", quantity: 1, unitCents: 15000 },
    ];
    expect(inv.totals(items, 0, 0)).toEqual({ subtotalCents: 334000, taxCents: 0, totalCents: 334000 });
    expect(inv.totals(items, 20000, 10.25)).toEqual({ subtotalCents: 334000, taxCents: 32185, totalCents: 346185 });
    expect(inv.totals([{ description: "x", quantity: 0.33, unitCents: 1000 }], 0, 0).subtotalCents).toBe(330);
    expect(inv.totals(items, 999999999, 10).totalCents).toBe(0);
  });
});

describe("an estimate", () => {
  let id: string;
  let slug: string;

  it("is numbered per business, and belongs to a customer the writer can see", async () => {
    await expect(inv.createInvoice(db, owner, { kind: "quote", contactId: ada, title: "x" })).rejects.toThrow(/estimate or invoice/);
    await expect(inv.createInvoice(db, owner, { kind: "estimate", contactId: ada, title: " " })).rejects.toThrow(/job/);
    await expect(inv.createInvoice(db, owner, { kind: "estimate", contactId: theirs, title: "x" })).rejects.toThrow(/not found/);
    await expect(inv.createInvoice(db, { userId: s.outsider, locationId: s.locationA }, { kind: "estimate", contactId: ada, title: "x" })).rejects.toThrow(/not found/);
    id = await inv.createInvoice(db, owner, { kind: "estimate", contactId: ada, title: "Garage floor, 2 car" });
    const other = await inv.createInvoice(db, outsider, { kind: "estimate", contactId: theirs, title: "Patio" });
    const second = await inv.createInvoice(db, owner, { kind: "estimate", contactId: ada, title: "Basement" });
    const numbers = await Promise.all([id, second].map(async (each) => (await inv.getInvoice(db, owner, each))!.number));
    expect(numbers).toEqual([1, 2]);
    expect((await inv.getInvoice(db, outsider, other))!.number).toBe(1);
    expect(await inv.getInvoice(db, outsider, id)).toBeNull();
    await inv.deleteInvoice(db, owner, second);
  });

  it("adds up lines, a discount and sales tax", async () => {
    await inv.addItem(db, owner, id, { description: "Epoxy flake floor, 440 sq ft", quantity: "440", price: "7.25" });
    await inv.addItem(db, owner, id, { description: "Crack repair", quantity: "", price: "$150" });
    await inv.addItem(db, owner, id, { description: "Mistake", quantity: "1", price: "5" });
    await expect(inv.addItem(db, owner, id, { description: "", quantity: "1", price: "5" })).rejects.toThrow(/what the line is for/);
    await expect(inv.addItem(db, owner, id, { description: "x", quantity: "0", price: "5" })).rejects.toThrow(/quantity/);
    await expect(inv.addItem(db, owner, id, { description: "x", quantity: "1", price: "five" })).rejects.toThrow(/price/);
    await inv.removeItem(db, owner, id, 2);
    await inv.removeItem(db, owner, id, 99);
    await expect(inv.updateDetails(db, owner, id, { title: "Garage floor", notes: "", discount: "9999", taxPercent: "", dueDate: "" })).rejects.toThrow(/discount is more/);
    await expect(inv.updateDetails(db, owner, id, { title: "Garage floor", notes: "", discount: "", taxPercent: "lots", dueDate: "" })).rejects.toThrow(/percent/);
    await inv.updateDetails(db, owner, id, {
      title: "Garage floor, 2 car",
      notes: "90 days same as cash, subject to credit approval.",
      discount: "200",
      taxPercent: "10.25%",
      dueDate: "2026-12-31",
    });
    const estimate = (await inv.getInvoice(db, owner, id))!;
    slug = estimate.slug;
    expect(estimate).toMatchObject({
      kind: "estimate",
      status: "draft",
      subtotalCents: 334000,
      discountCents: 20000,
      taxPercent: 10.25,
      taxCents: 32185,
      totalCents: 346185,
      dueDate: "2026-12-31",
      contactName: "Ada Lovelace",
    });
    expect(estimate.items.map((item) => [item.description, item.quantity, item.unitCents])).toEqual([
      ["Epoxy flake floor, 440 sq ft", 440, 725],
      ["Crack repair", 1, 15000],
    ]);
    // The stored total can never drift from the lines: it is worked out again on every change.
    const stored = await test.admin.query("select total_cents from invoices where id = $1", [id]);
    expect(stored.rows[0].total_cents).toBe(inv.totals(estimate.items, 20000, 10.25).totalCents);
  });

  it("shows the customer nothing until it is sent", async () => {
    expect(await inv.getPublicInvoice(db, slug)).toBeNull();
    expect(await inv.answerEstimate(db, slug, "accepted")).toBe(false);
    const empty = await inv.createInvoice(db, owner, { kind: "estimate", contactId: ada, title: "Empty" });
    await expect(inv.sendInvoice(db, owner, empty, "SMS", { senders, siteBase: SITE })).rejects.toThrow(/at least one line/);
    await inv.deleteInvoice(db, owner, empty);
  });

  it("texts the customer their link and notes the first look", async () => {
    await expect(inv.sendInvoice(db, owner, id, "Fax", { senders, siteBase: SITE })).rejects.toThrow(/text or email/);
    await expect(inv.sendInvoice(db, owner, id, "SMS", { senders: {}, siteBase: SITE })).rejects.toThrow(/not connected/);
    expect((await inv.getInvoice(db, owner, id))!.status).toBe("draft");
    await inv.sendInvoice(db, owner, id, "SMS", { senders, siteBase: SITE });
    expect(outbox).toEqual([
      {
        to: "+13125550100",
        from: "+13125550999",
        subject: null,
        body: `Hi Ada, here is your estimate from Location A for Garage floor, 2 car ($3,461.85). You can look it over and accept it here: ${SITE}/i/${slug}`,
      },
    ]);
    expect((await inv.getInvoice(db, owner, id))!).toMatchObject({ status: "sent", viewedAt: null });

    const looked = new Date("2026-12-08T18:00:00Z");
    const seen = (await inv.getPublicInvoice(db, slug, looked))!;
    expect(seen).toMatchObject({ kind: "estimate", number: 1, totalCents: 346185, customer: "Ada Lovelace", business: { name: "Location A" } });
    expect(Object.keys(seen)).not.toContain("contactId");
    await inv.getPublicInvoice(db, slug, new Date("2026-12-09T18:00:00Z"));
    expect((await inv.getInvoice(db, owner, id))!.viewedAt).toEqual(looked);
    expect(await inv.getPublicInvoice(db, "a".repeat(24))).toBeNull();
    expect(await inv.getPublicInvoice(db, "../../etc/passwd")).toBeNull();
  });

  it("is accepted once by the customer, and is then locked", async () => {
    expect(await inv.answerEstimate(db, slug, "maybe")).toBe(false);
    expect(await inv.answerEstimate(db, slug, "accepted", new Date("2026-12-08T19:00:00Z"))).toBe(true);
    expect(await inv.answerEstimate(db, slug, "declined")).toBe(false);
    expect((await inv.getInvoice(db, owner, id))!).toMatchObject({ status: "accepted", answeredAt: new Date("2026-12-08T19:00:00Z") });
    expect((await listNotes(db, owner, ada)).map((note) => note.body)).toContain("Estimate 1 was accepted by the customer on their link.");
    await expect(inv.addItem(db, owner, id, { description: "Sneaky extra", quantity: "1", price: "500" })).rejects.toThrow(/accepted/);
    await expect(inv.updateDetails(db, owner, id, { title: "x", notes: "", discount: "", taxPercent: "", dueDate: "" })).rejects.toThrow(/accepted/);
    await expect(inv.recordPayment(db, owner, id, { amount: "100", method: "cash", reference: "", receivedOn: "" })).rejects.toThrow(/not found/);
  });

  it("becomes an invoice with the same lines and total", async () => {
    const invoiceId = await inv.invoiceFromEstimate(db, owner, id);
    const invoice = (await inv.getInvoice(db, owner, invoiceId))!;
    expect(invoice).toMatchObject({ kind: "invoice", number: 1, status: "draft", totalCents: 346185, fromEstimate: id, notes: "90 days same as cash, subject to credit approval." });
    expect(invoice.slug).not.toBe(slug);
    await expect(inv.invoiceFromEstimate(db, outsider, id)).rejects.toThrow(/not found/);
    await inv.deleteInvoice(db, owner, invoiceId);
  });
});

describe("an invoice", () => {
  let id: string;

  beforeAll(async () => {
    id = await inv.createInvoice(db, owner, { kind: "invoice", contactId: ada, title: "Garage floor, 2 car" });
    await inv.addItem(db, owner, id, { description: "Epoxy flake floor", quantity: "1", price: "3,200" });
  });

  it("can be shared by link without sending anything", async () => {
    await inv.markSent(db, owner, id);
    expect(outbox).toEqual([]);
    const invoice = (await inv.getInvoice(db, owner, id))!;
    expect(invoice.status).toBe("sent");
    expect((await inv.getPublicInvoice(db, invoice.slug))!.totalCents).toBe(320000);
    expect(await inv.answerEstimate(db, invoice.slug, "accepted")).toBe(false);
  });

  it("emails the link, and says why when it cannot", async () => {
    await inv.sendInvoice(db, owner, id, "Email", { senders, siteBase: SITE });
    expect(outbox[0]).toMatchObject({ to: "ada@example.test", subject: "Invoice 2 from Location A" });
    expect(outbox[0].body).toContain("here is your invoice from Location A for Garage floor, 2 car ($3,200.00).");
    await setDnd(db, owner, ada, true);
    await expect(inv.sendInvoice(db, owner, id, "Email", { senders, siteBase: SITE })).rejects.toThrow(/opted out/);
    await setDnd(db, owner, ada, false);
    await expect(inv.sendInvoice(db, owner, id, "Email", { senders, siteBase: "" })).rejects.toThrow(/site address/);
  });

  it("is paid off by payments, never more than is owed", async () => {
    const pay = (amount: string, method = "check") => inv.recordPayment(db, owner, id, { amount, method, reference: "#1042", receivedOn: "2026-12-08" });
    await expect(pay("0")).rejects.toThrow(/amount/);
    await expect(pay("100", "barter")).rejects.toThrow(/how it was paid/);
    await expect(pay("3200.01")).rejects.toThrow(/Only \$3,200.00 is still owed/);
    await expect(inv.recordPayment(db, outsider, id, { amount: "5", method: "cash", reference: "", receivedOn: "" })).rejects.toThrow(/not found/);
    await pay("1,600");
    let invoice = (await inv.getInvoice(db, owner, id))!;
    expect(invoice).toMatchObject({ status: "sent", paidCents: 160000 });
    await expect(inv.addItem(db, owner, id, { description: "Extra", quantity: "1", price: "5" })).rejects.toThrow(/payment has been recorded/);
    await expect(pay("1600.01")).rejects.toThrow(/Only \$1,600.00/);
    await inv.recordPayment(db, rep, id, { amount: "1600", method: "card", reference: "", receivedOn: "" });
    invoice = (await inv.getInvoice(db, owner, id))!;
    expect(invoice).toMatchObject({ status: "paid", paidCents: 320000 });
    const check = invoice.payments.find((payment) => payment.method === "check")!;
    expect([check.amountCents, check.reference, check.receivedOn]).toEqual([160000, "#1042", "2026-12-08"]);
    await expect(pay("1")).rejects.toThrow(/already paid/);
    expect((await inv.getPublicInvoice(db, invoice.slug))!).toMatchObject({ status: "paid", paidCents: 320000 });
    await expect(inv.voidInvoice(db, owner, id)).rejects.toThrow(/paid invoice/);
  });

  it("lets only an admin take a payment back or delete", async () => {
    const [first] = (await inv.getInvoice(db, owner, id))!.payments;
    await expect(inv.removePayment(db, rep, first.id)).rejects.toThrow(/admin/);
    await expect(inv.deleteInvoice(db, rep, id)).rejects.toThrow(/admin/);
    await inv.removePayment(db, owner, first.id);
    expect((await inv.getInvoice(db, owner, id))!).toMatchObject({ status: "sent", paidCents: 160000 });
  });

  it("adds up what is owed and what came in", async () => {
    const estimate = await inv.createInvoice(db, owner, { kind: "estimate", contactId: ada, title: "Patio" });
    await inv.addItem(db, owner, estimate, { description: "Patio coating", quantity: "1", price: "1800" });
    await inv.markSent(db, owner, estimate);
    const now = new Date("2026-12-20T18:00:00Z");
    expect(await inv.getMoneySummary(db, owner, "America/Chicago", now)).toEqual({
      owedCents: 160000,
      owedCount: 1,
      paidThisMonthCents: 160000,
      openEstimatesCents: 180000,
      openEstimates: 1,
    });
    expect((await inv.getMoneySummary(db, owner, "America/Chicago", new Date("2027-01-05T18:00:00Z"))).paidThisMonthCents).toBe(0);
    expect(await inv.getMoneySummary(db, outsider, "America/Chicago", now)).toMatchObject({ owedCents: 0, paidThisMonthCents: 0 });
    expect((await inv.listInvoices(db, owner, "invoice")).map((row) => [row.number, row.status, row.paidCents])).toEqual([[2, "sent", 160000]]);
    expect((await inv.listForContact(db, owner, ada)).length).toBe(3);
    expect(await inv.listForContact(db, outsider, ada)).toEqual([]);
  });

  it("keeps the database closed to the wrong hands", async () => {
    for (const table of ["invoices", "payments"]) {
      const seen = await test.as(s.outsider, (client) => client.query(`select 1 from ${table}`));
      expect([table, seen.rowCount]).toEqual([table, 1 - Number(table === "payments")]);
    }
    const forged = test
      .as(s.owner, (client) =>
        client.query(
          "insert into payments (location_id, invoice_id, amount_cents, method, provider, recorded_by) values ($1, $2, 100, 'card', 'stripe', $3)",
          [s.locationA, id, s.owner],
        ),
      )
      .then(() => "allowed", (error: Error) => error.message);
    expect(await forged).toMatch(/row-level security/);
    const edited = test
      .as(s.owner, (client) => client.query("update payments set amount_cents = 1"))
      .then(() => "allowed", (error: Error) => error.message);
    expect(await edited).toMatch(/permission denied/);
    await inv.voidInvoice(db, owner, id).catch(() => {});
  });
});
