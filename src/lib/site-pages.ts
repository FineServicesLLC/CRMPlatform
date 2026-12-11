import { randomBytes } from "node:crypto";
import type { PoolClient, QueryResultRow } from "pg";
import { isId, type Actor } from "./contacts";
import type { Db } from "./db";
import type { Question } from "./forms";

/**
 * Funnels: landing pages. A business makes a page from a template, fills in
 * its own words, photos, prices and reviews, and shares the link (as an ad's
 * destination, in a text, on a QR code). One of its lead forms is built into
 * the page, so every answer lands in Contacts like any other form answer.
 *
 * Building runs as the signed-in person. Showing a page to the public is
 * system work keyed on the page's hard-to-guess link.
 */

export class PageError extends Error {}

export type BeforeAfter = { before: string; after: string; label: string };
export type PriceRow = { name: string; price: string; note: string };
export type Quote = { text: string; name: string };

export type PageContent = {
  /** Short line by the logo, e.g. the business's slogan. */
  tagline: string;
  headline: string;
  subhead: string;
  /** Big photo at the top. */
  heroImage: string;
  /** Logo on a dark background. Empty uses the business's own logo, if any. */
  logoImage: string;
  /** Button and highlight color, as #rrggbb. */
  accent: string;
  /** What the buttons that jump to the form say. */
  cta: string;
  /** Up to four short promises under the headline. */
  badges: string[];
  beforeAfter: BeforeAfter[];
  pricesTitle: string;
  prices: PriceRow[];
  priceNote: string;
  /** Payment plan line. Shown in its own band when filled in. */
  financing: string;
  reviewsTitle: string;
  reviews: Quote[];
  /** Also show 5-star reviews read from the connected Google Business Profile. */
  googleReviews: boolean;
  formTitle: string;
  formIntro: string;
  phone: string;
  /** Where the business works, e.g. "Chicago and 50 miles around". */
  area: string;
  /** Facebook Pixel ID: counts page views and form sends for ads. Digits only. */
  pixelId: string;
};

export type SitePage = {
  id: string;
  slug: string;
  name: string;
  template: "quote";
  content: PageContent;
  formId: string | null;
  isActive: boolean;
};
export type SitePageSummary = Pick<SitePage, "id" | "slug" | "name" | "isActive"> & {
  formName: string | null;
  leads: number;
};

export const LIMITS = { badges: 4, beforeAfter: 3, prices: 4, reviews: 6 } as const;

export const TEMPLATES = {
  quote: {
    label: "Quote landing page",
    blurb: "Big photo, before and after, prices, payment plan, reviews, and your quote form built in. Made for ads.",
  },
} as const;

/** What a new page starts with. Every word can be changed in the editor. */
export const STARTER_CONTENT: PageContent = {
  tagline: "",
  headline: "A floor you'll be proud of, done right the first time",
  subhead: "Tell us about your floor and get a free, clear quote. No pressure, no surprises.",
  heroImage: "",
  logoImage: "",
  accent: "#0d6b64",
  cta: "Get my free quote",
  badges: ["Free estimate", "Clear price up front"],
  beforeAfter: [],
  pricesTitle: "What floors cost",
  prices: [],
  priceNote: "",
  financing: "",
  reviewsTitle: "What customers say",
  reviews: [],
  googleReviews: true,
  formTitle: "Get your free quote",
  formIntro: "Takes about a minute. We'll reach out with your price.",
  phone: "",
  area: "",
  pixelId: "",
};

/** The questions the template's quote form asks, besides name, phone and email. */
export const STARTER_QUESTIONS: Omit<Question, "key">[] = [
  {
    label: "What floor is it?",
    type: "select",
    options: ["Garage", "Basement", "Kitchen or other room", "Patio or porch", "Business"],
    required: true,
  },
  {
    label: "About how big is it?",
    type: "select",
    options: ["1-car garage (about 250 sq ft)", "2-car garage (about 450 sq ft)", "3-car garage (about 650 sq ft)", "Under 500 sq ft", "500 to 1,000 sq ft", "Over 1,000 sq ft", "Not sure"],
    required: true,
  },
  {
    label: "When do you want it done?",
    type: "select",
    options: ["As soon as possible", "Within 30 days", "In 1 to 3 months", "Just checking prices"],
    required: true,
  },
  {
    label: "What budget do you have in mind?",
    type: "select",
    options: ["Under $2,500", "$2,500 to $3,500", "$3,500 to $5,000", "$5,000 or more", "Not sure yet"],
    required: true,
  },
  { label: "ZIP code", type: "text", options: [], required: true },
];

// ------------------------------------------------------------- checking

const clip = (value: unknown, limit: number) =>
  String(value ?? "")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .trim()
    .slice(0, limit);

/**
 * A photo link the page may show: a secure web address, or a file from
 * Media Storage whose public link is on ("/m/..."). Anything else is refused,
 * so a page can never be made to load a script or an unsafe address.
 */
export function photoLink(raw: unknown, what = "photo"): string {
  const value = clip(raw, 600);
  if (!value) return "";
  if (/^\/m\/[a-z0-9]{20,40}$/.test(value)) return value;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new PageError(`The ${what} link must start with https:// (or be a Media link that starts with /m/).`);
  }
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new PageError(`The ${what} link must start with https:// (or be a Media link that starts with /m/).`);
  }
  return url.toString();
}

/** Checks and tidies everything an owner typed, so the page can trust it. */
export function cleanContent(raw: Partial<Record<keyof PageContent, unknown>>): PageContent {
  const accent = clip(raw.accent, 7).toLowerCase();
  if (accent && !/^#[0-9a-f]{6}$/.test(accent)) throw new PageError("The color must look like #7ed957.");
  const pixelId = clip(raw.pixelId, 30).replace(/\s/g, "");
  if (pixelId && !/^\d{8,20}$/.test(pixelId)) throw new PageError("The Facebook Pixel ID is the long number only, like 1312515880866719.");
  const list = <T>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : []);

  const beforeAfter = list<Partial<BeforeAfter>>(raw.beforeAfter)
    .map((pair, index) => ({
      before: photoLink(pair.before, `before photo ${index + 1}`),
      after: photoLink(pair.after, `after photo ${index + 1}`),
      label: clip(pair.label, 80),
    }))
    .filter((pair) => pair.before || pair.after);
  for (const [index, pair] of beforeAfter.entries()) {
    if (!pair.before || !pair.after) throw new PageError(`Before and after ${index + 1} needs both photos.`);
  }

  return {
    tagline: clip(raw.tagline, 60),
    headline: clip(raw.headline, 120) || STARTER_CONTENT.headline,
    subhead: clip(raw.subhead, 300),
    heroImage: photoLink(raw.heroImage, "top photo"),
    logoImage: photoLink(raw.logoImage, "logo"),
    accent: accent || STARTER_CONTENT.accent,
    cta: clip(raw.cta, 40) || STARTER_CONTENT.cta,
    badges: list<unknown>(raw.badges).map((badge) => clip(badge, 40)).filter(Boolean).slice(0, LIMITS.badges),
    beforeAfter: beforeAfter.slice(0, LIMITS.beforeAfter),
    pricesTitle: clip(raw.pricesTitle, 80),
    prices: list<Partial<PriceRow>>(raw.prices)
      .map((row) => ({ name: clip(row.name, 40), price: clip(row.price, 40), note: clip(row.note, 120) }))
      .filter((row) => row.name && row.price)
      .slice(0, LIMITS.prices),
    priceNote: clip(raw.priceNote, 200),
    financing: clip(raw.financing, 160),
    reviewsTitle: clip(raw.reviewsTitle, 80),
    reviews: list<Partial<Quote>>(raw.reviews)
      .map((review) => ({ text: clip(review.text, 600), name: clip(review.name, 60) }))
      .filter((review) => review.text)
      .slice(0, LIMITS.reviews),
    googleReviews: raw.googleReviews === true,
    formTitle: clip(raw.formTitle, 80) || STARTER_CONTENT.formTitle,
    formIntro: clip(raw.formIntro, 300),
    phone: clip(raw.phone, 30),
    area: clip(raw.area, 120),
    pixelId,
  };
}

/** Reads saved content, filling anything missing from the starter, so old pages keep working as fields are added. */
function readContent(saved: unknown): PageContent {
  const value = saved && typeof saved === "object" ? (saved as Partial<PageContent>) : {};
  return { ...STARTER_CONTENT, ...value };
}

// ------------------------------------------------------------- building

const SELECT = "select id, slug, name, template, content, form_id, is_active from site_pages";
const toPage = (row: QueryResultRow): SitePage => ({
  id: row.id,
  slug: row.slug,
  name: row.name,
  template: row.template,
  content: readContent(row.content),
  formId: row.form_id,
  isActive: row.is_active,
});

async function requireAdmin(client: PoolClient, locationId: string): Promise<void> {
  const result = await client.query("select public.is_location_admin($1) as ok", [locationId]);
  if (!result.rows[0].ok) throw new PageError("Only an admin can change pages.");
}

const newSlug = () => randomBytes(10).toString("hex").slice(0, 16);

export async function listPages(db: Db, actor: Actor): Promise<SitePageSummary[]> {
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select p.id, p.slug, p.name, p.is_active, f.name as form_name,
              (select count(*)::int from form_submissions s where s.form_id = p.form_id) as leads
         from site_pages p left join forms f on f.id = p.form_id
        where p.location_id = $1 order by p.date_added, p.id`,
      [actor.locationId],
    );
    return result.rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      name: row.name,
      isActive: row.is_active,
      formName: row.form_name,
      leads: row.leads,
    }));
  });
}

export async function getPage(db: Db, actor: Actor, id: string): Promise<SitePage | null> {
  if (!isId(id)) return null;
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(`${SELECT} where id = $1 and location_id = $2`, [id, actor.locationId]);
    return result.rows[0] ? toPage(result.rows[0]) : null;
  });
}

/**
 * Makes a page from the template, with its own quote form (the starter
 * questions, opening an opportunity in the business's first pipeline stage),
 * and returns the page's id.
 */
export async function createPage(db: Db, actor: Actor, rawName: string): Promise<string> {
  const name = clip(rawName, 120);
  if (!name) throw new PageError("Give the page a name.");
  return db.withUser(actor.userId, async (client) => {
    await requireAdmin(client, actor.locationId);
    const business = await client.query("select name, phone, logo_url from locations where id = $1", [actor.locationId]);
    const stage = await client.query(
      `select s.id from pipeline_stages s join pipelines p on p.id = s.pipeline_id
        where s.location_id = $1 order by p.date_added, s.position limit 1`,
      [actor.locationId],
    );
    const questions: Question[] = STARTER_QUESTIONS.map((question) => ({ ...question, key: `q_${randomBytes(4).toString("hex")}` }));
    const form = await client.query(
      `insert into forms (location_id, slug, name, headline, fields, tag, pipeline_stage_id, thanks)
       values ($1, $2, $3, $4, $5, 'landing page', $6, $7) returning id`,
      [
        actor.locationId,
        newSlug(),
        `${name} (form)`.slice(0, 120),
        STARTER_CONTENT.formTitle,
        JSON.stringify(questions),
        stage.rows[0]?.id ?? null,
        "Thanks! We got your request and will reach out shortly with your price.",
      ],
    );
    const row = business.rows[0] ?? {};
    let logoImage = "";
    try {
      logoImage = photoLink(row.logo_url);
    } catch {
      // A stored logo that is not a secure link is simply left out.
    }
    const content: PageContent = { ...STARTER_CONTENT, phone: clip(row.phone, 30), logoImage, tagline: "" };
    const page = await client.query(
      "insert into site_pages (location_id, slug, name, content, form_id) values ($1, $2, $3, $4, $5) returning id",
      [actor.locationId, newSlug(), name, JSON.stringify(content), form.rows[0].id],
    );
    return page.rows[0].id as string;
  });
}

export type PageInput = { name?: string; formId?: string; isActive?: boolean; content: Partial<Record<keyof PageContent, unknown>> };

export async function updatePage(db: Db, actor: Actor, id: string, input: PageInput): Promise<void> {
  const name = clip(input.name, 120);
  if (!name) throw new PageError("Give the page a name.");
  if (!isId(id)) throw new PageError("That page was not found.");
  const formId = clip(input.formId, 40);
  if (formId && !isId(formId)) throw new PageError("Choose a form from the list.");
  const content = cleanContent(input.content);
  await db.withUser(actor.userId, async (client) => {
    await requireAdmin(client, actor.locationId);
    if (formId) {
      const form = await client.query("select 1 from forms where id = $1 and location_id = $2", [formId, actor.locationId]);
      if (!form.rowCount) throw new PageError("Choose a form from the list.");
    }
    const result = await client.query(
      "update site_pages set name = $3, content = $4, form_id = $5, is_active = $6 where id = $1 and location_id = $2",
      [id, actor.locationId, name, JSON.stringify(content), formId || null, input.isActive !== false],
    );
    if (!result.rowCount) throw new PageError("That page was not found.");
  });
}

export async function deletePage(db: Db, actor: Actor, id: string): Promise<void> {
  if (!isId(id)) return;
  await db.withUser(actor.userId, async (client) => {
    await requireAdmin(client, actor.locationId);
    await client.query("delete from site_pages where id = $1 and location_id = $2", [id, actor.locationId]);
  });
}

// ------------------------------------------------------- the public side

export type PublicPage = {
  slug: string;
  name: string;
  content: PageContent;
  businessName: string;
  /** The built-in form, when it is set and switched on. */
  form: { slug: string; questions: Question[]; submitLabel: string } | null;
  /** From the connected Google Business Profile, when the owner wants them shown. */
  google: { rating: number | null; count: number; reviews: Quote[] } | null;
};

/** What a visitor is shown. Null when the link is wrong or the page is switched off. */
export async function getPublicPage(db: Db, slug: string): Promise<PublicPage | null> {
  if (!/^[a-z0-9]{8,40}$/.test(slug)) return null;
  return db.asSystem(async (client) => {
    const result = await client.query(
      `select p.slug, p.name, p.content, p.location_id, l.name as business_name,
              f.slug as form_slug, f.fields, f.submit_label, f.is_active as form_on
         from site_pages p join locations l on l.id = p.location_id
         left join forms f on f.id = p.form_id and f.location_id = p.location_id
        where p.slug = $1 and p.is_active`,
      [slug],
    );
    const row = result.rows[0];
    if (!row) return null;
    const content = readContent(row.content);
    let google: PublicPage["google"] = null;
    if (content.googleReviews) {
      const profile = await client.query("select snapshot from google_profiles where location_id = $1", [row.location_id]);
      const snapshot = profile.rows[0]?.snapshot as
        | { rating?: number | null; reviewCount?: number; reviews?: { stars?: number; comment?: string; name?: string }[] }
        | null
        | undefined;
      if (snapshot) {
        google = {
          rating: typeof snapshot.rating === "number" ? snapshot.rating : null,
          count: typeof snapshot.reviewCount === "number" ? snapshot.reviewCount : 0,
          reviews: (snapshot.reviews ?? [])
            .filter((review) => review.stars === 5 && clip(review.comment, 600).length >= 20)
            .slice(0, LIMITS.reviews)
            .map((review) => ({ text: clip(review.comment, 600), name: shortName(clip(review.name, 80)) })),
        };
      }
    }
    return {
      slug: row.slug,
      name: row.name,
      content,
      businessName: row.business_name,
      form: row.form_slug && row.form_on ? { slug: row.form_slug, questions: row.fields, submitLabel: row.submit_label } : null,
      google,
    };
  });
}

/** "Beresford Brown" becomes "Beresford B.", the way review sites show names. */
export function shortName(name: string): string {
  const parts = name.split(/\s+/).filter(Boolean);
  if (parts.length < 2) return name;
  return `${parts[0]} ${parts[parts.length - 1][0].toUpperCase()}.`;
}
