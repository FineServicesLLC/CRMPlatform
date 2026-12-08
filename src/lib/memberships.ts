import { formatPhone } from "./contacts";
import type { Actor } from "./contacts";
import type { Db } from "./db";
import { dayKey } from "./format";
import { addItem, createInvoice, formatCents, parseMoney } from "./invoices";

/**
 * Memberships: service plans the business sells (a yearly maintenance plan,
 * a quarterly cleaning) and the customers on them. Each membership has the
 * day it next renews; renewing moves that day on and can write the invoice.
 */

export class MembershipError extends Error {}

export const EVERY = { month: "month", quarter: "3 months", year: "year" } as const;
export type Every = keyof typeof EVERY;
const STEP: Record<Every, string> = { month: "1 month", quarter: "3 months", year: "1 year" };
const PER_YEAR: Record<Every, number> = { month: 12, quarter: 4, year: 1 };
export const STATUS_LABEL = { active: "Active", paused: "Paused", cancelled: "Cancelled" } as const;
export type Status = keyof typeof STATUS_LABEL;

const isId = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const isDay = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
const clip = (value: string, max: number) => value.replace(/\s+/g, " ").trim().slice(0, max);

/** Today's date where the business is. */
export const todayFor = (timeZone: string | null, now: Date = new Date()) => dayKey(now, timeZone || "America/Chicago");

/** A calendar day with its year, like "Dec 20, 2026": a yearly plan needs the year. */
export const formatRenewal = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });

export type Plan = { id: string; name: string; description: string | null; priceCents: number; every: Every; active: boolean; members: number };
export type Membership = {
  id: string;
  planId: string;
  planName: string;
  priceCents: number;
  every: Every;
  contactId: string;
  contactName: string | null;
  status: Status;
  startedOn: string;
  renewsOn: string;
  /** Days until it renews; negative when the day has passed. */
  dueIn: number;
  notes: string | null;
  lastInvoice: string | null;
};

export const priceLabel = (plan: { priceCents: number; every: Every }) => `${formatCents(plan.priceCents)} every ${EVERY[plan.every]}`;

export async function listPlans(db: Db, actor: Actor): Promise<Plan[]> {
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select p.id, p.name, p.description, p.price_cents, p.every, p.active,
              (select count(*)::int from memberships m where m.plan_id = p.id and m.status = 'active') as members
         from membership_plans p where p.location_id = $1 order by p.active desc, lower(p.name), p.id`,
      [actor.locationId],
    );
    return result.rows.map((row) => ({
      id: row.id, name: row.name, description: row.description, priceCents: row.price_cents, every: row.every, active: row.active, members: row.members,
    }));
  });
}

export type PlanInput = { name: string; description: string; price: string; every: string };

function cleanPlan(input: PlanInput) {
  const name = clip(input.name, 120);
  if (!name) throw new MembershipError("Give the plan a name, like “Yearly floor care”.");
  const priceCents = input.price.trim() === "0" ? 0 : parseMoney(input.price);
  if (priceCents === null) throw new MembershipError("Enter the price, like 199 or 49.50.");
  if (!Object.hasOwn(EVERY, input.every)) throw new MembershipError("Choose how often it renews.");
  return { name, description: input.description.trim().slice(0, 1000) || null, priceCents, every: input.every as Every };
}

const adminOnly = (count: number | null) => {
  if (!count) throw new MembershipError("Only an admin can change plans.");
};

export async function createPlan(db: Db, actor: Actor, input: PlanInput): Promise<string> {
  const plan = cleanPlan(input);
  return db.withUser(actor.userId, async (client) => {
    try {
      const made = await client.query(
        "insert into membership_plans (location_id, name, description, price_cents, every) values ($1, $2, $3, $4, $5) returning id",
        [actor.locationId, plan.name, plan.description, plan.priceCents, plan.every],
      );
      return made.rows[0].id as string;
    } catch (error) {
      if ((error as { code?: string }).code === "42501") throw new MembershipError("Only an admin can change plans.");
      throw error;
    }
  });
}

export async function updatePlan(db: Db, actor: Actor, id: string, input: PlanInput): Promise<void> {
  if (!isId(id)) throw new MembershipError("That plan was not found.");
  const plan = cleanPlan(input);
  await db.withUser(actor.userId, async (client) => {
    const changed = await client.query(
      "update membership_plans set name = $3, description = $4, price_cents = $5, every = $6 where id = $1 and location_id = $2",
      [id, actor.locationId, plan.name, plan.description, plan.priceCents, plan.every],
    );
    adminOnly(changed.rowCount);
  });
}

/** Stops (or starts again) selling a plan. Members already on it stay on it. */
export async function setPlanActive(db: Db, actor: Actor, id: string, active: boolean): Promise<void> {
  if (!isId(id)) throw new MembershipError("That plan was not found.");
  await db.withUser(actor.userId, async (client) => {
    adminOnly((await client.query("update membership_plans set active = $3 where id = $1 and location_id = $2", [id, actor.locationId, active])).rowCount);
  });
}

/** Removes a plan nobody was ever on. */
export async function deletePlan(db: Db, actor: Actor, id: string): Promise<void> {
  if (!isId(id)) throw new MembershipError("That plan was not found.");
  await db.withUser(actor.userId, async (client) => {
    const used = await client.query("select 1 from memberships where plan_id = $1 limit 1", [id]);
    if (used.rowCount) throw new MembershipError("Customers have been on this plan, so it cannot be deleted. Stop selling it instead.");
    adminOnly((await client.query("delete from membership_plans where id = $1 and location_id = $2", [id, actor.locationId])).rowCount);
  });
}

const MEMBER = `m.id, m.plan_id, p.name as plan_name, p.price_cents, p.every, m.contact_id, m.status, m.started_on::text as started_on,
  m.renews_on::text as renews_on, m.notes, m.last_invoice,
  (select coalesce(nullif(btrim(c.name, ' -'), ''), c.email::text, c.phone) from contacts c where c.id = m.contact_id and c.deleted_at is null) as contact_name`;

type Row = Record<string, unknown> & { due_in: number };
const toMembership = (row: Row): Membership => ({
  id: row.id as string,
  planId: row.plan_id as string,
  planName: row.plan_name as string,
  priceCents: row.price_cents as number,
  every: row.every as Every,
  contactId: row.contact_id as string,
  contactName: row.contact_name ? formatPhone(row.contact_name as string) : null,
  status: row.status as Status,
  startedOn: row.started_on as string,
  renewsOn: row.renews_on as string,
  dueIn: row.due_in,
  notes: row.notes as string | null,
  lastInvoice: row.last_invoice as string | null,
});

/** Everyone on a plan: active first by who renews soonest, then paused, then cancelled. `today` is the business's day. */
export async function listMemberships(db: Db, actor: Actor, today: string, filter: { contactId?: string } = {}): Promise<Membership[]> {
  const contactId = filter.contactId && isId(filter.contactId) ? filter.contactId : null;
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select ${MEMBER}, (m.renews_on - $2::date)::int as due_in
         from memberships m join membership_plans p on p.id = m.plan_id
        where m.location_id = $1 and ($3::uuid is null or m.contact_id = $3)
        order by case m.status when 'active' then 0 when 'paused' then 1 else 2 end, m.renews_on, m.id
        limit 500`,
      [actor.locationId, today, contactId],
    );
    return result.rows.map(toMembership);
  });
}

export type Summary = { active: number; yearlyCents: number; dueSoon: number; overdue: number };

/** `dueSoon` counts active memberships renewing within 30 days, `overdue` those whose day has passed. */
export function summarize(members: Membership[]): Summary {
  const active = members.filter((member) => member.status === "active");
  return {
    active: active.length,
    yearlyCents: active.reduce((sum, member) => sum + member.priceCents * PER_YEAR[member.every], 0),
    dueSoon: active.filter((member) => member.dueIn >= 0 && member.dueIn <= 30).length,
    overdue: active.filter((member) => member.dueIn < 0).length,
  };
}

export type EnrollInput = { planId: string; contactId: string; startedOn: string; notes: string };

/** Puts a customer on a plan. Its first renewal is one period after the start day. */
export async function enroll(db: Db, actor: Actor, input: EnrollInput, today: string): Promise<string> {
  if (!isId(input.planId)) throw new MembershipError("Pick a plan.");
  if (!isId(input.contactId)) throw new MembershipError("Pick the customer.");
  const startedOn = input.startedOn.trim() || today;
  if (!isDay(startedOn)) throw new MembershipError("That start date does not look right.");
  return db.withUser(actor.userId, async (client) => {
    const plan = await client.query("select every, active from membership_plans where id = $1 and location_id = $2", [input.planId, actor.locationId]);
    if (!plan.rows[0]) throw new MembershipError("That plan was not found.");
    if (!plan.rows[0].active) throw new MembershipError("That plan is no longer sold.");
    const contact = await client.query("select 1 from contacts where id = $1 and location_id = $2 and deleted_at is null", [input.contactId, actor.locationId]);
    if (!contact.rowCount) throw new MembershipError("That customer was not found.");
    const already = await client.query("select 1 from memberships where plan_id = $1 and contact_id = $2 and status <> 'cancelled'", [input.planId, input.contactId]);
    if (already.rowCount) throw new MembershipError("That customer is already on this plan.");
    const made = await client.query(
      `insert into memberships (location_id, plan_id, contact_id, started_on, renews_on, notes, created_by)
       values ($1, $2, $3, $4::date, ($4::date + $5::interval)::date, $6, $7) returning id`,
      [actor.locationId, input.planId, input.contactId, startedOn, STEP[plan.rows[0].every as Every], input.notes.trim().slice(0, 1000) || null, actor.userId],
    );
    return made.rows[0].id as string;
  });
}

/**
 * Renews an active membership: its renewal day moves on by one period (never
 * skipping a period, even when renewed late). With `bill`, an invoice for the
 * plan's price is written for the customer and returned to finish and send.
 */
export async function renew(db: Db, actor: Actor, id: string, bill: boolean): Promise<{ renewsOn: string; invoiceId: string | null }> {
  if (!isId(id)) throw new MembershipError("That membership was not found.");
  const moved = await db.withUser(actor.userId, async (client) => {
    const found = await client.query(
      `select m.status, m.contact_id, m.renews_on::text as renews_on, p.name, p.price_cents, p.every
         from memberships m join membership_plans p on p.id = m.plan_id
        where m.id = $1 and m.location_id = $2 for update of m`,
      [id, actor.locationId],
    );
    const member = found.rows[0];
    if (!member) throw new MembershipError("That membership was not found.");
    if (member.status !== "active") throw new MembershipError("Only an active membership can be renewed. Start it again first.");
    const next = await client.query("update memberships set renews_on = (renews_on + $2::interval)::date where id = $1 returning renews_on::text as renews_on", [
      id,
      STEP[member.every as Every],
    ]);
    return { member, renewsOn: next.rows[0].renews_on as string };
  });
  let invoiceId: string | null = null;
  if (bill && moved.member.price_cents > 0) {
    invoiceId = await createInvoice(db, actor, { kind: "invoice", contactId: moved.member.contact_id, title: `${moved.member.name} membership` });
    await addItem(db, actor, invoiceId, {
      description: `${moved.member.name}: ${moved.member.renews_on} to ${moved.renewsOn}`,
      quantity: "1",
      price: (moved.member.price_cents / 100).toFixed(2),
    });
    await db.withUser(actor.userId, (client) => client.query("update memberships set last_invoice = $2 where id = $1", [id, invoiceId]));
  }
  return { renewsOn: moved.renewsOn, invoiceId };
}

/** Pauses, cancels or starts a membership again. Starting again never leaves the renewal day in the past. */
export async function setStatus(db: Db, actor: Actor, id: string, status: string, today: string): Promise<void> {
  if (!isId(id) || !Object.hasOwn(STATUS_LABEL, status)) throw new MembershipError("That membership was not found.");
  await db.withUser(actor.userId, async (client) => {
    const found = await client.query("select status, plan_id, contact_id from memberships where id = $1 and location_id = $2 for update", [id, actor.locationId]);
    const member = found.rows[0];
    if (!member) throw new MembershipError("That membership was not found.");
    if (member.status === status) return;
    if (status === "active" && member.status === "cancelled") {
      const other = await client.query("select 1 from memberships where plan_id = $1 and contact_id = $2 and status <> 'cancelled' and id <> $3", [member.plan_id, member.contact_id, id]);
      if (other.rowCount) throw new MembershipError("That customer is already on this plan again.");
    }
    await client.query(
      "update memberships set status = $2, renews_on = case when $2 = 'active' then greatest(renews_on, $3::date) else renews_on end where id = $1",
      [id, status, today],
    );
  });
}
