import { createHash, randomBytes } from "node:crypto";
import type { PoolClient, QueryResultRow } from "pg";
import { isId, normalizePhone, type Actor } from "./contacts";
import type { Db } from "./db";
import { addDays, dayKey, zonedToUtc } from "./format";
import { quoteSecret, readToken } from "./quote-link";
import { priceFor, ROOMS, type QuotePackage, type RoomKey } from "./quote-pricing";
import { addStep, createWorkflow } from "./workflows";

export { contactToken, quoteLinkFor, quoteSecret, readToken } from "./quote-link";
export { priceFor, ROOMS, type QuotePackage, type RoomKey } from "./quote-pricing";

/**
 * Instant quotes. A lead opens one page, sees what their floor costs for every
 * package, picks one and books their own visit on the calendar. Nobody has to
 * call anyone, and a lead never waits on the owner to get a price.
 *
 * Setting the page up runs as the signed-in person. Showing it and taking a
 * booking is system work with no person behind it: everything the public
 * sends is checked here, prices are worked out again on the server, and the
 * chosen time is checked against the calendar inside the same lock that books it.
 */

export class QuoteError extends Error {}


export type QuotePage = {
  slug: string;
  isActive: boolean;
  headline: string;
  intro: string | null;
  packages: QuotePackage[];
  minimumJob: number;
  visitName: string;
  calendarId: string | null;
  visitDays: number[];
  firstStart: number;
  lastStart: number;
  visitMinutes: number;
  noticeHours: number;
  daysAhead: number;
  terms: string | null;
  thanks: string | null;
  tag: string | null;
  stageId: string | null;
};

export type QuotePageInput = {
  isActive?: boolean;
  headline?: string;
  intro?: string;
  packages?: { name?: string; low?: string | number; high?: string | number; blurb?: string }[];
  minimumJob?: string | number;
  visitName?: string;
  calendarId?: string;
  visitDays?: (string | number)[];
  firstStart?: string;
  lastStart?: string;
  visitMinutes?: string | number;
  noticeHours?: string | number;
  daysAhead?: string | number;
  terms?: string;
  thanks?: string;
  tag?: string;
  stageId?: string;
};

/** What a new page starts with: the owner's own price list, changeable any time. */
export const STARTER_PACKAGES: QuotePackage[] = [
  { key: "flake", name: "Flake", low: 6, high: 8, blurb: "Color chips in a hard topcoat. Hides dirt and has grip when it's wet." },
  { key: "solid-color", name: "Solid color", low: 8, high: 12, blurb: "One clean color with a glossy finish. Easy to sweep and mop." },
  { key: "metallic", name: "Metallic", low: 10, high: 18, blurb: "Swirled, marble-look finish. No two floors come out the same." },
];
const STARTER_TERMS =
  "This price is a range. Your exact price is set at the free visit, after we measure and test your concrete. Nothing is owed for the visit.";

const MAX_PACKAGES = 5;
const MIN_FEET = 50;
const MAX_FEET = 20000;
const clip = (value: unknown, limit: number) => String(value ?? "").trim().slice(0, limit);
const orNull = (value: string) => value || null;

const SELECT = `select slug, is_active, headline, intro, packages, minimum_job, visit_name, calendar_id, visit_days,
  first_start, last_start, visit_minutes, notice_hours, days_ahead, terms, thanks, tag, pipeline_stage_id from quote_pages`;
const toPage = (row: QueryResultRow): QuotePage => ({
  slug: row.slug,
  isActive: row.is_active,
  headline: row.headline,
  intro: row.intro,
  packages: row.packages,
  minimumJob: row.minimum_job,
  visitName: row.visit_name,
  calendarId: row.calendar_id,
  visitDays: row.visit_days,
  firstStart: row.first_start,
  lastStart: row.last_start,
  visitMinutes: row.visit_minutes,
  noticeHours: row.notice_hours,
  daysAhead: row.days_ahead,
  terms: row.terms,
  thanks: row.thanks,
  tag: row.tag,
  stageId: row.pipeline_stage_id,
});

// ------------------------------------------------------------- setting up

async function requireAdmin(client: PoolClient, locationId: string): Promise<void> {
  const result = await client.query("select public.is_location_admin($1) as ok", [locationId]);
  if (!result.rows[0].ok) throw new QuoteError("Only an admin can change the quote page.");
}

/** The business's quote page. An admin opening it the first time gets one made, switched off. */
export async function getQuotePage(db: Db, actor: Actor): Promise<QuotePage | null> {
  return db.withUser(actor.userId, async (client) => {
    const found = await client.query(`${SELECT} where location_id = $1`, [actor.locationId]);
    if (found.rowCount) return toPage(found.rows[0]);
    const admin = await client.query("select public.is_location_admin($1) as ok", [actor.locationId]);
    if (!admin.rows[0].ok) return null;
    await client.query(
      `insert into quote_pages (location_id, slug, packages, visit_name, terms, tag, intro)
       values ($1, $2, $3, 'Free concrete check', $4, 'instant quote', $5)
       on conflict (location_id) do nothing`,
      [
        actor.locationId,
        // 16 random characters: the link cannot be guessed or counted through.
        randomBytes(10).toString("hex").slice(0, 16),
        JSON.stringify(STARTER_PACKAGES),
        STARTER_TERMS,
        "Pick your room and size, see every price, then book a time for us to come out. No sales call.",
      ],
    );
    const again = await client.query(`${SELECT} where location_id = $1`, [actor.locationId]);
    return toPage(again.rows[0]);
  });
}

const readTime = (value: string | undefined, label: string): number => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? "").trim());
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) throw new QuoteError(`Pick the ${label}.`);
  return Number(match[1]) * 60 + Number(match[2]);
};
const readWhole = (value: unknown, label: string, min: number, max: number): number => {
  const number = Number(String(value ?? "").trim());
  if (!Number.isInteger(number) || number < min || number > max) {
    throw new QuoteError(`${label} must be a whole number from ${min} to ${max}.`);
  }
  return number;
};

export async function saveQuotePage(db: Db, actor: Actor, input: QuotePageInput): Promise<void> {
  const packages: QuotePackage[] = [];
  for (const [index, raw] of (input.packages ?? []).entries()) {
    const name = clip(raw.name, 60);
    const lowText = clip(raw.low, 10);
    const highText = clip(raw.high, 10);
    if (!name && !lowText && !highText) continue;
    if (!name) throw new QuoteError(`Name package ${index + 1}.`);
    const low = Number(lowText);
    const high = Number(highText);
    if (!(low > 0) || !(high > 0) || low > 1000 || high > 1000) {
      throw new QuoteError(`Give ${name} a low and a high price per square foot.`);
    }
    if (high < low) throw new QuoteError(`${name}: the high price can't be under the low price.`);
    packages.push({
      key: name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || `p${index + 1}`,
      name,
      low: Math.round(low * 100) / 100,
      high: Math.round(high * 100) / 100,
      blurb: clip(raw.blurb, 200),
    });
  }
  if (!packages.length) throw new QuoteError("Add at least one package with its prices.");
  if (packages.length > MAX_PACKAGES) throw new QuoteError(`Up to ${MAX_PACKAGES} packages.`);
  if (new Set(packages.map((pack) => pack.key)).size !== packages.length) throw new QuoteError("Give each package its own name.");

  const days = [...new Set((input.visitDays ?? []).map(Number))].filter((day) => Number.isInteger(day) && day >= 0 && day <= 6).sort();
  if (!days.length) throw new QuoteError("Pick at least one day for visits.");
  const firstStart = readTime(input.firstStart, "earliest visit time");
  const lastStart = readTime(input.lastStart, "latest visit time");
  if (lastStart < firstStart) throw new QuoteError("The latest visit can't be before the earliest.");
  const visitMinutes = readWhole(input.visitMinutes, "Visit length (minutes)", 15, 480);
  const noticeHours = readWhole(input.noticeHours, "Notice (hours)", 0, 336);
  const daysAhead = readWhole(input.daysAhead, "Days ahead", 1, 90);
  const minimumJob = clip(input.minimumJob, 10) ? readWhole(input.minimumJob, "Minimum job", 0, 1000000) : 0;
  const calendarId = clip(input.calendarId, 40);
  if (calendarId && !isId(calendarId)) throw new QuoteError("Choose a calendar from the list.");
  const stageId = clip(input.stageId, 40);
  if (stageId && !isId(stageId)) throw new QuoteError("Choose a pipeline stage from the list.");

  await db.withUser(actor.userId, async (client) => {
    await requireAdmin(client, actor.locationId);
    if (calendarId) {
      const found = await client.query("select 1 from calendars where id = $1 and location_id = $2", [calendarId, actor.locationId]);
      if (!found.rowCount) throw new QuoteError("Choose a calendar from the list.");
    }
    if (stageId) {
      const found = await client.query("select 1 from pipeline_stages where id = $1 and location_id = $2", [stageId, actor.locationId]);
      if (!found.rowCount) throw new QuoteError("Choose a pipeline stage from the list.");
    }
    const result = await client.query(
      `update quote_pages set is_active = $2, headline = $3, intro = $4, packages = $5, minimum_job = $6, visit_name = $7,
              calendar_id = $8, visit_days = $9, first_start = $10, last_start = $11, visit_minutes = $12,
              notice_hours = $13, days_ahead = $14, terms = $15, thanks = $16, tag = $17, pipeline_stage_id = $18
        where location_id = $1`,
      [
        actor.locationId,
        input.isActive === true,
        clip(input.headline, 120) || "See your price in 60 seconds",
        orNull(clip(input.intro, 600)),
        JSON.stringify(packages),
        minimumJob,
        clip(input.visitName, 60) || "Free estimate",
        calendarId || null,
        days,
        firstStart,
        lastStart,
        visitMinutes,
        noticeHours,
        daysAhead,
        orNull(clip(input.terms, 800)),
        orNull(clip(input.thanks, 500)),
        orNull(clip(input.tag, 60).toLowerCase()),
        stageId || null,
      ],
    );
    if (!result.rowCount) throw new QuoteError("Open the quote page once before saving it.");
  });
}

export type QuoteRequest = {
  id: string;
  contactId: string | null;
  contactName: string | null;
  room: string;
  squareFeet: number;
  packageName: string;
  low: number;
  high: number;
  visitAt: Date | null;
  dateAdded: Date;
};

export async function listQuoteRequests(db: Db, actor: Actor, limit = 50): Promise<QuoteRequest[]> {
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select q.id, q.contact_id, q.room, q.square_feet, q.package, q.low, q.high, q.date_added, a.start_time,
              coalesce(c.name, c.email::text, c.phone) as contact_name
         from quote_requests q
         left join contacts c on c.id = q.contact_id
         left join appointments a on a.id = q.appointment_id
        where q.location_id = $1 order by q.date_added desc, q.id limit $2`,
      [actor.locationId, limit],
    );
    return result.rows.map((row) => ({
      id: row.id,
      contactId: row.contact_id,
      contactName: row.contact_name,
      room: row.room,
      squareFeet: row.square_feet,
      packageName: row.package,
      low: row.low,
      high: row.high,
      visitAt: row.start_time,
      dateAdded: row.date_added,
    }));
  });
}

/** The text and email that send every new ad lead their own price link. */
export const FOLLOW_UP = {
  name: "Ad lead: text and email their price link",
  tag: "facebook lead",
  text:
    "Hi {{contact.first_name}}, thanks for reaching out about your floor. Here are your prices, and you can pick a time for us to come out, no phone call needed: {{quote_link}}",
  subject: "Your floor prices",
  email:
    "Hi {{contact.first_name}},\n\nThanks for reaching out. Your prices are here, laid out for every finish, and you can pick a time for your free visit right on the page:\n\n{{quote_link}}\n\nNo sales call needed. If anything's unclear, just reply to this email.",
} as const;

/** Makes the follow-up workflow as a draft, ready to look over and turn on. Returns its id. */
export async function createFollowUpWorkflow(db: Db, actor: Actor): Promise<string> {
  const id = await createWorkflow(db, actor, { name: FOLLOW_UP.name, trigger: "tag_added", triggerConfig: { tag: FOLLOW_UP.tag } });
  await addStep(db, actor, id, "send_sms", { body: FOLLOW_UP.text });
  await addStep(db, actor, id, "send_email", { subject: FOLLOW_UP.subject, body: FOLLOW_UP.email });
  return id;
}

// ------------------------------------------------------- the public side

export type Slot = { start: string; day: string; time: string };
export type PublicQuote = {
  slug: string;
  businessName: string;
  headline: string;
  intro: string | null;
  packages: QuotePackage[];
  minimumJob: number;
  visitName: string;
  terms: string | null;
  slots: Slot[];
  /** Set when the link was sent to a known contact: they skip typing their details. */
  known: { firstName: string | null; hasAddress: boolean } | null;
};

type PageRow = QueryResultRow & { location_id: string; timezone: string; business_name: string };

async function findPage(client: PoolClient, slug: string): Promise<PageRow | null> {
  if (!/^[a-z0-9]{8,40}$/.test(slug)) return null;
  const result = await client.query(
    `select q.*, l.timezone, l.name as business_name
       from quote_pages q join locations l on l.id = q.location_id
      where q.slug = $1 and q.is_active`,
    [slug],
  );
  return (result.rows[0] as PageRow) ?? null;
}

const dayLabel = (day: string) =>
  new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
const timeLabel = (minutes: number) => {
  const hour = Math.floor(minutes / 60);
  const minute = minutes % 60;
  return `${hour % 12 || 12}${minute ? `:${String(minute).padStart(2, "0")}` : ""} ${hour < 12 ? "AM" : "PM"}`;
};

/** Open visit times: on the page's days and hours, with enough notice, clear of every booked appointment. */
async function openSlots(client: PoolClient, page: PageRow, now: Date): Promise<Slot[]> {
  const zone = page.timezone || "America/Chicago";
  const earliest = now.getTime() + page.notice_hours * 3600000;
  const today = dayKey(now, zone);
  const busy = await client.query(
    `select start_time, end_time from appointments
      where location_id = $1 and status not in ('cancelled', 'invalid')
        and end_time > $2 and start_time < $3`,
    [page.location_id, now, new Date(now.getTime() + (page.days_ahead + 2) * 86400000)],
  );
  const taken = busy.rows.map((row) => [row.start_time.getTime(), row.end_time.getTime()] as const);
  const slots: Slot[] = [];
  for (let offset = 0; offset <= page.days_ahead; offset++) {
    const day = addDays(today, offset);
    const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
    if (!page.visit_days.includes(weekday)) continue;
    for (let minute = page.first_start; minute <= page.last_start; minute += page.visit_minutes) {
      const clock = `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
      const start = zonedToUtc(`${day}T${clock}`, zone);
      if (!start || start.getTime() < earliest) continue;
      const end = start.getTime() + page.visit_minutes * 60000;
      if (taken.some(([from, to]) => start.getTime() < to && end > from)) continue;
      slots.push({ start: start.toISOString(), day: dayLabel(day), time: timeLabel(minute) });
    }
  }
  return slots;
}

/** What a visitor is shown. Null when the link is wrong or the page is switched off. */
export async function getPublicQuote(
  db: Db,
  slug: string,
  options: { token?: string; secret?: string; now?: Date } = {},
): Promise<PublicQuote | null> {
  return db.asSystem(async (client) => {
    const page = await findPage(client, slug);
    if (!page) return null;
    const contactId = readToken(options.token, options.secret ?? quoteSecret());
    let known: PublicQuote["known"] = null;
    if (contactId) {
      const found = await client.query(
        `select first_name, address1 from contacts where id = $1 and location_id = $2 and deleted_at is null`,
        [contactId, page.location_id],
      );
      if (found.rowCount) known = { firstName: found.rows[0].first_name, hasAddress: Boolean(found.rows[0].address1) };
    }
    return {
      slug: page.slug,
      businessName: page.business_name,
      headline: page.headline,
      intro: page.intro,
      packages: page.packages,
      minimumJob: page.minimum_job,
      visitName: page.visit_name,
      terms: page.terms,
      slots: await openSlots(client, page, options.now ?? new Date()),
      known,
    };
  });
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** At most this many bookings from one sender in an hour, and this many to one business. */
const SENDER_LIMIT = 4;
const PAGE_LIMIT = 60;

export type Booking =
  | { ok: true; when: string; visitName: string; packageName: string; low: number; high: number; thanks: string | null }
  | { ok: false; error: string; slotsChanged?: boolean };

/**
 * Takes one booking from the public. `values` is whatever the browser sent;
 * `sender` is the visitor's network address, kept only as a salted one-way
 * fingerprint to slow floods.
 */
export async function bookQuote(
  db: Db,
  slug: string,
  values: Record<string, string>,
  context: { sender: string; salt: string; secret?: string; now?: Date },
): Promise<Booking> {
  const refuse = (error: string, slotsChanged = false): Booking => ({ ok: false, error, ...(slotsChanged && { slotsChanged }) });
  const now = context.now ?? new Date();
  const room = clip(values.room, 20) as RoomKey;
  if (!Object.hasOwn(ROOMS, room)) return refuse("Pick your room.");
  const squareFeet = Number(clip(values.squareFeet, 8));
  if (!Number.isInteger(squareFeet) || squareFeet < MIN_FEET || squareFeet > MAX_FEET) {
    return refuse(`Give the size in square feet, from ${MIN_FEET} to ${MAX_FEET.toLocaleString("en-US")}.`);
  }
  const startText = clip(values.start, 40);
  const start = new Date(startText);
  if (!startText || Number.isNaN(start.getTime())) return refuse("Pick a time for your visit.");

  return db.asSystem(async (client): Promise<Booking> => {
    const page = await findPage(client, slug);
    if (!page) return refuse("This page is not available.");
    const location = page.location_id;
    // A filled-in hidden box means a robot. It is told "booked" and nothing is kept.
    if (clip(values.website, 10)) return refuse("Something went wrong. Please call us.");

    const pack = (page.packages as QuotePackage[]).find((entry) => entry.key === clip(values.package, 40));
    if (!pack) return refuse("Pick a package.");
    if (page.terms && values.agree !== "on") return refuse("Please check the box to show you've read how pricing works.");

    const tokenContact = readToken(values.token, context.secret ?? quoteSecret());
    let contactId: string | undefined;
    let firstName = clip(values.firstName, 80);
    if (tokenContact) {
      const found = await client.query(
        "select id, first_name, phone, email from contacts where id = $1 and location_id = $2 and deleted_at is null",
        [tokenContact, location],
      );
      if (found.rowCount && (found.rows[0].phone || found.rows[0].email)) {
        contactId = found.rows[0].id;
        firstName ||= found.rows[0].first_name ?? "";
      }
    }
    const lastName = clip(values.lastName, 80);
    const emailTyped = clip(values.email, 200).toLowerCase();
    const phoneTyped = clip(values.phone, 40);
    if (!contactId) {
      if (!firstName) return refuse("Please tell us your name.");
      if (!phoneTyped) return refuse("Please give your phone number so we can confirm your visit.");
    }
    if (emailTyped && !EMAIL.test(emailTyped)) return refuse("That email address does not look right.");
    const phone = phoneTyped ? normalizePhone(phoneTyped) : null;
    if (phoneTyped && !phone) return refuse("That phone number does not look right. Use all 10 digits.");
    const email = emailTyped || null;
    const address = clip(values.address, 200);
    const city = clip(values.city, 80);
    const zip = clip(values.zip, 10);
    if (!address) return refuse("Please give the address of the job, so we know where to come.");
    if (zip && !/^\d{5}(-\d{4})?$/.test(zip)) return refuse("That ZIP code does not look right.");
    const notes = clip(values.notes, 1000);
    const senderHash = createHash("sha256").update(`${context.salt}:${context.sender}`).digest("hex").slice(0, 32);

    // One booking at a time per business, so two people can't take the same time.
    await client.query("select pg_advisory_xact_lock(hashtext('quotes'), hashtext($1))", [location]);
    const recent = await client.query(
      `select count(*) filter (where sender_hash = $2)::int as sender, count(*)::int as everyone
         from quote_requests where location_id = $1 and date_added > $3::timestamptz - interval '1 hour'`,
      [location, senderHash, now],
    );
    if (recent.rows[0].sender >= SENDER_LIMIT || recent.rows[0].everyone >= PAGE_LIMIT) {
      return refuse("Too many requests just now. Please try again in a few minutes, or call us.");
    }
    const open = await openSlots(client, page, now);
    const slot = open.find((entry) => entry.start === start.toISOString());
    if (!slot) return refuse("Sorry, that time was just taken. Please pick another.", true);

    if (!contactId) {
      const match = await client.query(
        `select id from contacts
          where location_id = $1 and deleted_at is null
            and (($2::citext is not null and email = $2::citext) or ($3::text is not null and phone = $3))
          order by (phone = $3) desc nulls last, date_added limit 1`,
        [location, email, phone],
      );
      contactId = match.rows[0]?.id;
    }
    const source = "Instant quote page";
    if (contactId) {
      // Fill gaps only: what the business already has wins over the page.
      await client.query(
        `update contacts set first_name = coalesce(first_name, $2), last_name = coalesce(last_name, $3),
                email = coalesce(email, $4), phone = coalesce(phone, $5), address1 = coalesce(address1, $6),
                city = coalesce(city, $7), postal_code = coalesce(postal_code, $8), last_activity = $9
          where id = $1`,
        [contactId, orNull(firstName), orNull(lastName), email, phone, address, orNull(city), orNull(zip), now],
      );
    } else {
      const inserted = await client.query(
        `insert into contacts (location_id, first_name, last_name, email, phone, address1, city, postal_code, type, source, date_added, last_activity)
         values ($1, $2, $3, $4, $5, $6, $7, $8, 'lead', $9, $10, $10) returning id`,
        [location, firstName, orNull(lastName), email, phone, address, orNull(city), orNull(zip), source, now],
      );
      contactId = inserted.rows[0].id as string;
    }

    const price = priceFor(squareFeet, pack, page.minimum_job);
    const money = (value: number) => `$${value.toLocaleString("en-US")}`;
    const roomLabel = ROOMS[room].label;
    const place = [address, city, zip].filter(Boolean).join(", ");
    const summary = [
      `Room: ${roomLabel}, about ${squareFeet.toLocaleString("en-US")} sq ft`,
      `Package: ${pack.name} (${money(price.low)} to ${money(price.high)})`,
      `Address: ${place}`,
      ...(values.textOk === "on" ? ["OK to text: Yes"] : []),
      ...(notes ? [`Notes: ${notes}`] : []),
    ];

    let calendarId = page.calendar_id as string | null;
    if (!calendarId) {
      const first = await client.query(
        "select id from calendars where location_id = $1 and is_active order by date_added, id limit 1",
        [location],
      );
      calendarId =
        first.rows[0]?.id ??
        (await client.query("insert into calendars (location_id, name) values ($1, 'Estimates') returning id", [location])).rows[0].id;
    }
    const appointment = await client.query(
      `insert into appointments (location_id, calendar_id, contact_id, title, notes, address, start_time, end_time, status)
       values ($1, $2, $3, $4, $5, $6, $7, $8, 'confirmed') returning id`,
      [
        location,
        calendarId,
        contactId,
        `${page.visit_name}: ${pack.name}, ${roomLabel.toLowerCase()}`,
        summary.join("\n"),
        place,
        start,
        new Date(start.getTime() + page.visit_minutes * 60000),
      ],
    );

    await client.query("insert into notes (location_id, contact_id, title, body, date_added) values ($1, $2, $3, $4, $5)", [
      location,
      contactId,
      source,
      [`Booked a ${page.visit_name.toLowerCase()} for ${slot.day} at ${slot.time} from the instant quote page.`, ...summary].join("\n"),
      now,
    ]);

    if (page.tag) {
      await client.query("insert into tags (location_id, name) values ($1, $2) on conflict (location_id, name) do nothing", [
        location,
        page.tag,
      ]);
      await client.query(
        `insert into contact_tags (contact_id, tag_id, location_id)
         select $2, t.id, t.location_id from tags t where t.location_id = $1 and t.name = $3
         on conflict do nothing`,
        [location, contactId, page.tag],
      );
    }

    // The quote goes on the lead's open opportunity, or a new one on the page's stage.
    const openDeal = await client.query(
      `select id from opportunities where contact_id = $1 and status = 'open' and deleted_at is null
        order by created_at desc limit 1`,
      [contactId],
    );
    if (openDeal.rowCount) {
      await client.query("update opportunities set monetary_value = $2 where id = $1 and monetary_value = 0", [
        openDeal.rows[0].id,
        price.low,
      ]);
    } else if (page.pipeline_stage_id) {
      const stage = await client.query("select pipeline_id from pipeline_stages where id = $1 and location_id = $2", [
        page.pipeline_stage_id,
        location,
      ]);
      if (stage.rowCount) {
        await client.query(
          `insert into opportunities (location_id, name, contact_id, pipeline_id, pipeline_stage_id, status, source, monetary_value, created_at)
           values ($1, $2, $3, $4, $5, 'open', $6, $7, $8)`,
          [location, [firstName, lastName].filter(Boolean).join(" ") || "Instant quote", contactId, stage.rows[0].pipeline_id, page.pipeline_stage_id, source, price.low, now],
        );
      }
    }

    await client.query(
      `insert into quote_requests (location_id, contact_id, appointment_id, room, square_feet, package, low, high, answers, sender_hash, date_added)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
      [location, contactId, appointment.rows[0].id, roomLabel, squareFeet, pack.name, price.low, price.high, JSON.stringify({ address: place, notes }), senderHash, now],
    );
    return {
      ok: true,
      when: `${slot.day} at ${slot.time}`,
      visitName: page.visit_name,
      packageName: pack.name,
      low: price.low,
      high: price.high,
      thanks: page.thanks,
    };
  });
}
