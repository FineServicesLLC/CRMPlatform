import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createContact, type Actor } from "../src/lib/contacts";
import { createDb, type Db } from "../src/lib/db";
import { getInvoice } from "../src/lib/invoices";
import * as m from "../src/lib/memberships";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

let test: TestDb;
let db: Db;
let s: Seed;
let owner: Actor;
let rep: Actor;
let outsider: Actor;
let ada: string;
let bob: string;
let theirs: string;
const TODAY = "2026-12-08";

beforeAll(async () => {
  test = await createTestDb();
  s = await seed(test);
  db = createDb(test.url);
  owner = { userId: s.owner, locationId: s.locationA };
  rep = { userId: s.rep, locationId: s.locationA };
  outsider = { userId: s.outsider, locationId: s.locationB };
  ada = await createContact(db, owner, { firstName: "Ada", lastName: "Lovelace", phone: "3125550100" });
  bob = await createContact(db, owner, { firstName: "Bob", phone: "3125550101" });
  theirs = await createContact(db, outsider, { firstName: "Olive", phone: "3125550199" });
});

afterAll(async () => {
  await db.end();
  await test.close();
});

describe("plans", () => {
  it("are made and priced by admins only", async () => {
    await expect(m.createPlan(db, rep, { name: "Yearly care", description: "", price: "199", every: "year" })).rejects.toThrow(/Only an admin/);
    await expect(m.createPlan(db, owner, { name: " ", description: "", price: "199", every: "year" })).rejects.toThrow(/name/);
    await expect(m.createPlan(db, owner, { name: "x", description: "", price: "abc", every: "year" })).rejects.toThrow(/price/);
    await expect(m.createPlan(db, owner, { name: "x", description: "", price: "10", every: "week" })).rejects.toThrow(/how often/);
    const id = await m.createPlan(db, owner, { name: "Yearly care", description: "One visit a year", price: "199", every: "year" });
    await expect(m.updatePlan(db, rep, id, { name: "Free!", description: "", price: "0", every: "year" })).rejects.toThrow(/Only an admin/);
    expect(await m.listPlans(db, rep)).toMatchObject([{ id, name: "Yearly care", priceCents: 19900, every: "year", active: true, members: 0 }]);
    expect(m.priceLabel({ priceCents: 19900, every: "year" })).toBe("$199.00 every year");
    expect(await m.listPlans(db, outsider)).toEqual([]);
  });
});

describe("members", () => {
  let yearly: string;
  let monthly: string;
  let adaYearly: string;

  beforeAll(async () => {
    yearly = (await m.listPlans(db, owner))[0].id;
    monthly = await m.createPlan(db, owner, { name: "Monthly clean", description: "", price: "49.50", every: "month" });
  });

  it("signs a customer up, with the first renewal one period after the start", async () => {
    adaYearly = await m.enroll(db, owner, { planId: yearly, contactId: ada, startedOn: "2026-01-31", notes: "Paid cash" }, TODAY);
    await m.enroll(db, owner, { planId: monthly, contactId: bob, startedOn: "", notes: "" }, TODAY);
    const members = await m.listMemberships(db, owner, TODAY);
    expect(members.map((member) => [member.contactName, member.planName, member.startedOn, member.renewsOn, member.dueIn])).toEqual([
      ["Bob", "Monthly clean", "2026-12-08", "2027-01-08", 31],
      ["Ada Lovelace", "Yearly care", "2026-01-31", "2027-01-31", 54],
    ]);
    expect(m.summarize(members)).toEqual({ active: 2, yearlyCents: 19900 + 4950 * 12, dueSoon: 0, overdue: 0 });
    expect(m.summarize(await m.listMemberships(db, owner, "2027-01-10"))).toMatchObject({ dueSoon: 1, overdue: 1 });
  });

  it("refuses doubles, other businesses' customers and plans no longer sold", async () => {
    await expect(m.enroll(db, owner, { planId: yearly, contactId: ada, startedOn: "", notes: "" }, TODAY)).rejects.toThrow(/already on this plan/);
    await expect(m.enroll(db, owner, { planId: yearly, contactId: theirs, startedOn: "", notes: "" }, TODAY)).rejects.toThrow(/customer was not found/);
    await expect(m.enroll(db, outsider, { planId: yearly, contactId: theirs, startedOn: "", notes: "" }, TODAY)).rejects.toThrow(/plan was not found/);
    await expect(m.enroll(db, owner, { planId: yearly, contactId: bob, startedOn: "31/01/2026", notes: "" }, TODAY)).rejects.toThrow(/start date/);
    await m.setPlanActive(db, owner, monthly, false);
    await expect(m.enroll(db, owner, { planId: monthly, contactId: ada, startedOn: "", notes: "" }, TODAY)).rejects.toThrow(/no longer sold/);
    await m.setPlanActive(db, owner, monthly, true);
    expect((await m.listMemberships(db, outsider, TODAY)).length).toBe(0);
  });

  it("renews by one period and can write the invoice for it", async () => {
    const plain = await m.renew(db, rep, adaYearly, false);
    expect(plain).toEqual({ renewsOn: "2028-01-31", invoiceId: null });
    const billed = await m.renew(db, owner, adaYearly, true);
    expect(billed.renewsOn).toBe("2029-01-31");
    const invoice = await getInvoice(db, owner, billed.invoiceId!);
    expect(invoice).toMatchObject({ kind: "invoice", status: "draft", title: "Yearly care membership", totalCents: 19900, contactId: ada });
    expect(invoice?.items[0].description).toBe("Yearly care: 2028-01-31 to 2029-01-31");
    expect((await m.listMemberships(db, owner, TODAY, { contactId: ada }))[0].lastInvoice).toBe(billed.invoiceId);
    await expect(m.renew(db, outsider, adaYearly, true)).rejects.toThrow(/not found/);
  });

  it("pauses, cancels and starts again without leaving the renewal day in the past", async () => {
    await m.setStatus(db, rep, adaYearly, "paused", TODAY);
    await expect(m.renew(db, owner, adaYearly, false)).rejects.toThrow(/Only an active membership/);
    expect(m.summarize(await m.listMemberships(db, owner, TODAY)).active).toBe(1);
    await m.setStatus(db, owner, adaYearly, "cancelled", TODAY);
    // Cancelled frees the customer to be signed up to the plan afresh.
    const again = await m.enroll(db, owner, { planId: yearly, contactId: ada, startedOn: "", notes: "" }, TODAY);
    await expect(m.setStatus(db, owner, adaYearly, "active", TODAY)).rejects.toThrow(/already on this plan again/);
    await m.setStatus(db, owner, again, "cancelled", TODAY);
    await m.setStatus(db, owner, adaYearly, "active", "2030-06-01");
    expect((await m.listMemberships(db, owner, "2030-06-01", { contactId: ada })).find((member) => member.id === adaYearly)).toMatchObject({ status: "active", renewsOn: "2030-06-01", dueIn: 0 });
    await expect(m.setStatus(db, outsider, adaYearly, "cancelled", TODAY)).rejects.toThrow(/not found/);
    await expect(m.setStatus(db, owner, adaYearly, "deleted", TODAY)).rejects.toThrow(/not found/);
  });

  it("keeps a plan that customers have been on, and deletes one nobody used", async () => {
    await expect(m.deletePlan(db, owner, yearly)).rejects.toThrow(/cannot be deleted/);
    const unused = await m.createPlan(db, owner, { name: "Trial", description: "", price: "0", every: "quarter" });
    await expect(m.deletePlan(db, rep, unused)).rejects.toThrow(/Only an admin/);
    await m.deletePlan(db, owner, unused);
    expect((await m.listPlans(db, owner)).map((plan) => plan.name)).toEqual(["Monthly clean", "Yearly care"]);
  });

  it("works out today's date where the business is", () => {
    expect(m.todayFor("America/Chicago", new Date("2026-12-08T03:00:00Z"))).toBe("2026-12-07");
    expect(m.todayFor(null, new Date("2026-12-08T12:00:00Z"))).toBe("2026-12-08");
  });
});
