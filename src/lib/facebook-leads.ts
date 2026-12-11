import { createHmac, timingSafeEqual } from "node:crypto";
import type { PoolClient } from "pg";
import { normalizePhone, type Actor } from "./contacts";
import type { Db } from "./db";

/**
 * Facebook (Meta) lead ads.
 *
 * Meta calls the webhook the moment someone submits a lead form. The notice
 * only carries ids, so each lead is stored first, then its answers are fetched
 * from Meta and turned into a contact, an ad source, a note with the extra
 * answers and an opportunity on the chosen pipeline stage.
 */

export const GRAPH_VERSION = "v27.0";
const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;
const MAX_ATTEMPTS = 8;

export class FacebookError extends Error {}

// ------------------------------------------------------------- the webhook

/** The word Meta must send back when the webhook address is first saved. */
export function verifyToken(connectionString: string): string {
  return createHmac("sha256", connectionString).update("crm-platform facebook webhook v1").digest("hex").slice(0, 40);
}

/** True when the request body was signed with this app secret. */
export function signatureMatches(appSecret: string, rawBody: string, header: string | null): boolean {
  if (!header?.startsWith("sha256=")) return false;
  const expected = Buffer.from(createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex"), "utf8");
  const given = Buffer.from(header.slice("sha256=".length).trim().toLowerCase(), "utf8");
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export type LeadNotice = {
  leadgenId: string;
  pageId: string;
  formId: string | null;
  adId: string | null;
  createdAt: Date | null;
};

const digits = (value: unknown): string | null => {
  const text = typeof value === "number" ? String(value) : typeof value === "string" ? value.trim() : "";
  return /^[0-9]{1,30}$/.test(text) ? text : null;
};

/** Picks the new-lead notices out of a webhook body. Anything else is ignored. */
export function readNotices(body: unknown): LeadNotice[] {
  const notices: LeadNotice[] = [];
  if (!body || typeof body !== "object" || (body as { object?: unknown }).object !== "page") return notices;
  const entries = (body as { entry?: unknown }).entry;
  for (const entry of Array.isArray(entries) ? entries : []) {
    const changes = (entry as { changes?: unknown })?.changes;
    for (const change of Array.isArray(changes) ? changes : []) {
      if ((change as { field?: unknown })?.field !== "leadgen") continue;
      const value = ((change as { value?: unknown }).value ?? {}) as Record<string, unknown>;
      const leadgenId = digits(value.leadgen_id);
      const pageId = digits(value.page_id) ?? digits((entry as { id?: unknown }).id);
      if (!leadgenId || !pageId) continue;
      const seconds = Number(value.created_time);
      notices.push({
        leadgenId,
        pageId,
        formId: digits(value.form_id),
        adId: digits(value.ad_id),
        createdAt: Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000) : null,
      });
    }
  }
  return notices;
}

// ------------------------------------------------------- reading the answers

export type LeadDetails = {
  id: string;
  created_time?: string;
  ad_id?: string;
  ad_name?: string;
  adset_name?: string;
  campaign_id?: string;
  campaign_name?: string;
  form_id?: string;
  platform?: string;
  is_organic?: boolean;
  field_data?: { name?: string; values?: unknown[] }[];
  /** The form's questions, saved alongside so stored answers can be read later. */
  form_questions?: FormQuestion[] | null;
  /** Why Meta would not share the form's questions, when it would not. */
  form_questions_error?: string | null;
};

/**
 * One question on a Meta lead form. A multiple-choice answer arrives as the
 * option's key (for example "o2"), not the words the person tapped, so the
 * options are needed to turn it back into "ASAP" or "$5,000+".
 */
export type FormQuestion = {
  key: string;
  label?: string;
  type?: string;
  options?: { key?: string; value?: string }[];
};

export type MappedLead = {
  firstName: string | null;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  companyName: string | null;
  address1: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
  /** Answers to the form's own questions, in the order asked. */
  answers: { question: string; answer: string }[];
};

const STANDARD: Record<string, keyof Omit<MappedLead, "answers"> | "fullName"> = {
  full_name: "fullName",
  first_name: "firstName",
  last_name: "lastName",
  email: "email",
  work_email: "email",
  phone_number: "phone",
  work_phone_number: "phone",
  company_name: "companyName",
  street_address: "address1",
  city: "city",
  state: "state",
  province: "state",
  zip_code: "postalCode",
  post_code: "postalCode",
  country: "country",
};

const readable = (key: string) => {
  const words = key.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : key;
};

/** Answer values with any option keys swapped for the option's words. */
function answerText(question: FormQuestion | undefined, values: unknown[]): string {
  const words = new Map((question?.options ?? []).map((option) => [String(option.key ?? ""), String(option.value ?? "").trim()]));
  return values
    .map((value) => String(value ?? "").trim())
    .map((value) => words.get(value) || value)
    .filter(Boolean)
    .join(", ")
    .slice(0, 2000);
}

/**
 * Turns a lead form's answers into contact fields plus the leftover answers.
 * With the form's questions, each answer is shown under the question as it
 * was asked and with the choice's own words.
 */
export function mapLead(details: LeadDetails, questions: FormQuestion[] | null = details.form_questions ?? null): MappedLead {
  const lead: MappedLead = {
    firstName: null,
    lastName: null,
    email: null,
    phone: null,
    companyName: null,
    address1: null,
    city: null,
    state: null,
    postalCode: null,
    country: null,
    answers: [],
  };
  let fullName: string | null = null;
  const asked = new Map((questions ?? []).map((question) => [String(question.key ?? ""), question]));
  for (const field of details.field_data ?? []) {
    const key = String(field.name ?? "").trim();
    const question = asked.get(key);
    const answer = answerText(question, field.values ?? []);
    if (!key || !answer) continue;
    const target = STANDARD[key.toLowerCase()];
    if (target === "fullName") fullName = answer;
    else if (target === "email") lead.email ??= /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(answer) ? answer.toLowerCase() : null;
    else if (target === "phone") lead.phone ??= normalizePhone(answer);
    else if (target) lead[target] ??= answer.slice(0, 200);
    else lead.answers.push({ question: question?.label?.trim() || readable(key), answer });
  }
  if (fullName && !lead.firstName && !lead.lastName) {
    const parts = fullName.split(/\s+/);
    lead.firstName = parts[0].slice(0, 200);
    lead.lastName = parts.slice(1).join(" ").slice(0, 200) || null;
  }
  return lead;
}

export type Fetcher = (
  url: string,
  init: { method?: string; headers: Record<string, string>; body?: string },
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

// The token travels in a header, never in the address, so it stays out of logs.
const withToken = (token: string, method?: string) => ({ method, headers: { Authorization: `Bearer ${token}` } });

const FULL_FIELDS = "id,created_time,ad_id,ad_name,adset_name,campaign_id,campaign_name,form_id,platform,is_organic,field_data";
const BASIC_FIELDS = "id,created_time,ad_id,form_id,field_data";

const graphMessage = (body: unknown, status: number) => {
  const error = (body as { error?: { message?: unknown; code?: unknown } } | null)?.error;
  return `Facebook answered ${status}${error?.code ? ` (code ${String(error.code)})` : ""}: ${String(error?.message ?? "no details").slice(0, 300)}`;
};

/** Reads one lead's answers from Meta. */
export async function fetchLead(fetcher: Fetcher, pageAccessToken: string, leadgenId: string): Promise<LeadDetails> {
  for (const fields of [FULL_FIELDS, BASIC_FIELDS]) {
    const url = `${GRAPH}/${encodeURIComponent(leadgenId)}?fields=${fields}`;
    const response = await fetcher(url, withToken(pageAccessToken));
    const body = await response.json().catch(() => null);
    if (response.ok && body && typeof body === "object" && "id" in body) return body as LeadDetails;
    // An unknown field name is error 100: ask again for the documented basics.
    const code = (body as { error?: { code?: unknown } } | null)?.error?.code;
    if (fields === FULL_FIELDS && Number(code) === 100) continue;
    throw new FacebookError(graphMessage(body, response.status));
  }
  throw new FacebookError("Facebook did not return the lead.");
}

/**
 * Reads a lead form's questions and their choices. Best effort: a lead is
 * still imported when Meta will not share them, only with less readable
 * answers, so this never throws. `error` says why Meta refused, to show the
 * business on the settings screen.
 */
export async function readFormQuestions(
  fetcher: Fetcher,
  pageAccessToken: string,
  formId: string | null | undefined,
): Promise<{ questions: FormQuestion[] | null; error: string | null }> {
  if (!formId || !/^[0-9]{1,30}$/.test(formId)) return { questions: null, error: "The lead did not say which form it came from." };
  try {
    const url = `${GRAPH}/${encodeURIComponent(formId)}?fields=questions`;
    const response = await fetcher(url, withToken(pageAccessToken));
    const body = (await response.json().catch(() => null)) as { questions?: unknown } | null;
    if (!response.ok || !Array.isArray(body?.questions)) {
      return { questions: null, error: response.ok ? "Facebook sent the form without its questions." : graphMessage(body, response.status) };
    }
    const questions = body.questions
      .filter((question): question is FormQuestion => typeof (question as FormQuestion)?.key === "string")
      .map((question) => ({
        key: question.key,
        label: typeof question.label === "string" ? question.label.slice(0, 300) : undefined,
        type: typeof question.type === "string" ? question.type : undefined,
        options: Array.isArray(question.options)
          ? question.options.map((option) => ({ key: String(option?.key ?? ""), value: String(option?.value ?? "").slice(0, 300) }))
          : undefined,
      }));
    return { questions, error: null };
  } catch (error) {
    return { questions: null, error: `Could not reach Facebook: ${error instanceof Error ? error.message.slice(0, 200) : "unknown error"}` };
  }
}

/** The form's questions, or null when Meta will not share them. */
export async function fetchFormQuestions(fetcher: Fetcher, pageAccessToken: string, formId: string | null | undefined): Promise<FormQuestion[] | null> {
  return (await readFormQuestions(fetcher, pageAccessToken, formId)).questions;
}

/** The choices an admin saved for a form, for when Meta will not share it. */
async function savedForm(db: Db, locationId: string, formId: string | null | undefined): Promise<FormQuestion[] | null> {
  if (!formId) return null;
  return db.asSystem(async (client) => {
    const row = await client.query("select questions from facebook_forms where location_id = $1 and form_id = $2", [locationId, formId]);
    const questions = row.rows[0]?.questions;
    return Array.isArray(questions) && questions.length ? (questions as FormQuestion[]) : null;
  });
}

/** The form's questions from Meta, or else the ones saved on the settings screen. */
async function questionsFor(
  db: Db,
  fetcher: Fetcher,
  pageAccessToken: string,
  locationId: string,
  formId: string | null | undefined,
): Promise<{ questions: FormQuestion[] | null; error: string | null }> {
  const read = await readFormQuestions(fetcher, pageAccessToken, formId);
  if (read.questions) return read;
  if (read.error) console.error("facebook lead form questions not read", formId, read.error);
  return { questions: await savedForm(db, locationId, formId), error: read.error };
}

/** Tells Meta to send this Page's new leads to the app. */
export async function subscribePage(fetcher: Fetcher, pageId: string, pageAccessToken: string): Promise<void> {
  const url = `${GRAPH}/${encodeURIComponent(pageId)}/subscribed_apps?subscribed_fields=leadgen`;
  const response = await fetcher(url, withToken(pageAccessToken, "POST"));
  const body = await response.json().catch(() => null);
  if (!response.ok || !(body as { success?: unknown } | null)?.success) throw new FacebookError(graphMessage(body, response.status));
}

/** Looks the Page up with its token: proves the two belong together. */
export async function lookUpPage(fetcher: Fetcher, pageId: string, pageAccessToken: string): Promise<string> {
  const url = `${GRAPH}/${encodeURIComponent(pageId)}?fields=id,name`;
  const response = await fetcher(url, withToken(pageAccessToken));
  const body = (await response.json().catch(() => null)) as { id?: unknown; name?: unknown } | null;
  if (!response.ok || String(body?.id ?? "") !== pageId) throw new FacebookError(graphMessage(body, response.status));
  return String(body?.name ?? "").slice(0, 200) || pageId;
}

// ------------------------------------------------------------ the connection

export type Connection = {
  pageId: string;
  pageName: string | null;
  pipelineId: string | null;
  stageId: string | null;
  enabled: boolean;
};

export type ConnectionInput = {
  pageId: string;
  pageAccessToken: string;
  appSecret: string;
  pipelineId: string | null;
  stageId: string | null;
};

async function requireAdmin(client: PoolClient, actor: Actor): Promise<void> {
  const row = await client.query(
    "select 1 from location_users where location_id = $1 and user_id = $2 and role = 'admin'",
    [actor.locationId, actor.userId],
  );
  if (!row.rowCount) throw new FacebookError("Only an admin can change the Facebook connection.");
}

/** The connection without its secrets, for the settings screen. */
export async function getConnection(db: Db, actor: Actor): Promise<Connection | null> {
  return db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    const row = await client.query(
      "select page_id, page_name, pipeline_id, pipeline_stage_id, enabled from facebook_connections where location_id = $1",
      [actor.locationId],
    );
    const found = row.rows[0];
    return found
      ? {
          pageId: found.page_id,
          pageName: found.page_name,
          pipelineId: found.pipeline_id,
          stageId: found.pipeline_stage_id,
          enabled: found.enabled,
        }
      : null;
  });
}

/**
 * Saves the connection. The Page id and token are checked against Meta first,
 * and the Page is told to send its leads here. A blank token or secret keeps
 * the one already saved.
 */
export async function saveConnection(db: Db, actor: Actor, input: ConnectionInput, fetcher: Fetcher): Promise<void> {
  const pageId = input.pageId.trim();
  if (!/^[0-9]{3,30}$/.test(pageId)) throw new FacebookError("The Page ID is the long number from the Page's About section.");
  const existing = await db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    const row = await client.query(
      "select page_access_token, app_secret from facebook_connections where location_id = $1",
      [actor.locationId],
    );
    return row.rows[0] as { page_access_token: string; app_secret: string } | undefined;
  });
  const token = input.pageAccessToken.trim() || existing?.page_access_token || "";
  const secret = input.appSecret.trim() || existing?.app_secret || "";
  if (!token) throw new FacebookError("Paste the Page access token.");
  if (!/^[0-9a-f]{32}$/i.test(secret)) throw new FacebookError("The app secret is 32 letters and numbers, from the Meta app's Basic settings.");

  const pageName = await lookUpPage(fetcher, pageId, token);
  await subscribePage(fetcher, pageId, token);

  await db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    const stage = input.stageId
      ? await client.query(
          "select pipeline_id from pipeline_stages where id = $1 and location_id = $2 and pipeline_id = $3",
          [input.stageId, actor.locationId, input.pipelineId],
        )
      : null;
    if (stage && !stage.rowCount) throw new FacebookError("That pipeline stage was not found.");
    try {
      await client.query(
        `insert into facebook_connections
           (location_id, page_id, page_name, page_access_token, app_secret, pipeline_id, pipeline_stage_id)
         values ($1, $2, $3, $4, $5, $6, $7)
         on conflict (location_id) do update set
           page_id = excluded.page_id, page_name = excluded.page_name,
           page_access_token = excluded.page_access_token, app_secret = excluded.app_secret,
           pipeline_id = excluded.pipeline_id, pipeline_stage_id = excluded.pipeline_stage_id,
           enabled = true, date_updated = now()`,
        [actor.locationId, pageId, pageName, token, secret, stage ? input.pipelineId : null, stage ? input.stageId : null],
      );
    } catch (error) {
      if ((error as { code?: string }).code === "23505") throw new FacebookError("That Page is already connected to another business.");
      throw error;
    }
  });
}

export async function removeConnection(db: Db, actor: Actor): Promise<void> {
  await db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    await client.query("delete from facebook_connections where location_id = $1", [actor.locationId]);
  });
}

export type LeadRow = {
  id: string;
  status: "received" | "imported" | "failed";
  error: string | null;
  contactId: string | null;
  contactName: string | null;
  receivedAt: Date;
  /** Why the form's multiple-choice answers could not be turned into words, if so. */
  answersProblem: string | null;
};

/** The latest leads received, newest first, for the settings screen. */
export async function listLeads(db: Db, actor: Actor, limit = 20): Promise<LeadRow[]> {
  return db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    const rows = await client.query(
      `select l.id, l.status, l.error, l.contact_id, c.name as contact_name, l.received_at,
              case when jsonb_typeof(l.details -> 'form_questions') = 'array' then null
                   when l.details ? 'form_questions'
                     then coalesce(l.details ->> 'form_questions_error', 'Facebook did not share the form.')
              end as answers_problem
         from facebook_leads l left join contacts c on c.id = l.contact_id and c.deleted_at is null
        where l.location_id = $1 order by l.received_at desc limit $2`,
      [actor.locationId, limit],
    );
    return rows.rows.map((row) => ({
      id: row.id,
      status: row.status,
      error: row.error,
      contactId: row.contact_name ? row.contact_id : null,
      contactName: row.contact_name,
      receivedAt: row.received_at,
      answersProblem: row.status === "imported" ? (row.answers_problem ?? null) : null,
    }));
  });
}

// ----------------------------------------------------------- receiving leads

/** The app secrets of the Pages named in a webhook body, to check its signature. */
export async function secretsForPages(db: Db, pageIds: string[]): Promise<string[]> {
  if (!pageIds.length) return [];
  return db.asSystem(async (client) => {
    const rows = await client.query(
      "select distinct app_secret from facebook_connections where page_id = any($1) and enabled",
      [pageIds],
    );
    return rows.rows.map((row) => row.app_secret as string);
  });
}

/** Stores the notices. A lead seen before is left as it is. Returns the new rows' ids. */
export async function storeNotices(db: Db, notices: LeadNotice[]): Promise<string[]> {
  if (!notices.length) return [];
  return db.asSystem(async (client) => {
    const ids: string[] = [];
    for (const notice of notices) {
      const row = await client.query(
        `insert into facebook_leads (location_id, leadgen_id, page_id, form_id, ad_id, lead_created_at)
         select fc.location_id, $1, $2, $3, $4, $5 from facebook_connections fc where fc.page_id = $2 and fc.enabled
         on conflict (leadgen_id) do nothing returning id`,
        [notice.leadgenId, notice.pageId, notice.formId, notice.adId, notice.createdAt],
      );
      if (row.rowCount) ids.push(row.rows[0].id);
    }
    return ids;
  });
}

const noteBody = (lead: MappedLead, details: LeadDetails) => {
  const lines = ["New lead from a Facebook lead form."];
  if (details.campaign_name) lines.push(`Campaign: ${details.campaign_name}`);
  if (details.adset_name) lines.push(`Ad set: ${details.adset_name}`);
  if (details.ad_name) lines.push(`Ad: ${details.ad_name}`);
  if (details.platform) lines.push(`Placed on: ${details.platform}`);
  for (const { question, answer } of lead.answers) lines.push(`${question}: ${answer}`);
  return lines.join("\n");
};

/**
 * Fetches one stored lead from Meta and saves it as a contact. A person
 * already here (same email, else same phone) is updated instead of doubled.
 * Returns true when the lead ended up imported.
 */
export async function processLead(db: Db, fetcher: Fetcher, leadRowId: string): Promise<boolean> {
  const pending = await db.asSystem(async (client) => {
    const row = await client.query(
      `update facebook_leads l set attempts = l.attempts + 1
         from facebook_connections fc
        where l.id = $1 and l.status <> 'imported' and fc.location_id = l.location_id and fc.page_id = l.page_id
        returning l.leadgen_id, l.location_id, l.form_id, l.ad_id, l.lead_created_at,
                  fc.page_access_token, fc.pipeline_id, fc.pipeline_stage_id`,
      [leadRowId],
    );
    return row.rows[0];
  });
  if (!pending) return false;

  try {
    const fetched = await fetchLead(fetcher, pending.page_access_token, pending.leadgen_id);
    const form = await questionsFor(db, fetcher, pending.page_access_token, pending.location_id, fetched.form_id ?? pending.form_id);
    const details: LeadDetails = { ...fetched, form_questions: form.questions, form_questions_error: form.error };
    const lead = mapLead(details);
    if (!lead.email && !lead.phone && !lead.firstName && !lead.lastName) {
      throw new FacebookError("The lead has no name, email or phone number.");
    }
    const created = details.created_time ? new Date(details.created_time) : pending.lead_created_at;
    const when = created && !Number.isNaN(new Date(created).getTime()) ? new Date(created) : new Date();

    await db.asSystem(async (client) => {
      const location = pending.location_id as string;
      // One lead at a time per business, so two leads from the same person
      // arriving together cannot both create a contact.
      await client.query("select pg_advisory_xact_lock(hashtext('facebook-leads'), hashtext($1))", [location]);

      const match = await client.query(
        `select id from contacts
          where location_id = $1 and deleted_at is null
            and (($2::citext is not null and email = $2::citext) or ($3::text is not null and phone = $3))
          order by (email = $2::citext) desc nulls last, date_added limit 1`,
        [location, lead.email, lead.phone],
      );
      let contactId = match.rows[0]?.id as string | undefined;
      if (contactId) {
        // Fill gaps only: what the business typed in wins over the form.
        await client.query(
          `update contacts set
             first_name = coalesce(first_name, $2), last_name = coalesce(last_name, $3),
             email = coalesce(email, $4), phone = coalesce(phone, $5),
             company_name = coalesce(company_name, $6), address1 = coalesce(address1, $7),
             city = coalesce(city, $8), state = coalesce(state, $9),
             postal_code = coalesce(postal_code, $10), country = coalesce(country, $11),
             last_activity = $12
           where id = $1`,
          [contactId, lead.firstName, lead.lastName, lead.email, lead.phone, lead.companyName, lead.address1, lead.city, lead.state, lead.postalCode, lead.country, when],
        );
      } else {
        const inserted = await client.query(
          `insert into contacts
             (location_id, first_name, last_name, email, phone, company_name, address1, city, state,
              postal_code, country, type, source, date_added, last_activity)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'lead', 'Facebook lead form', $12, $12)
           returning id`,
          [location, lead.firstName, lead.lastName, lead.email, lead.phone, lead.companyName, lead.address1, lead.city, lead.state, lead.postalCode, lead.country, when],
        );
        contactId = inserted.rows[0].id as string;
      }

      // The first ad source is kept for good; the latest is replaced each time.
      for (const kind of ["first", "last"] as const) {
        await client.query(
          `insert into contact_attributions
             (location_id, contact_id, kind, session_source, campaign, campaign_id, utm_source, utm_medium,
              utm_content, medium, medium_id, date_added)
           values ($1, $2, $3, 'Paid Social', $4, $5, 'facebook', 'paid', $6, 'facebook', $7, $8)
           on conflict (contact_id, kind) do ${
             kind === "first"
               ? "nothing"
               : `update set session_source = excluded.session_source, campaign = excluded.campaign,
                    campaign_id = excluded.campaign_id, utm_source = excluded.utm_source,
                    utm_medium = excluded.utm_medium, utm_content = excluded.utm_content,
                    medium = excluded.medium, medium_id = excluded.medium_id, date_added = excluded.date_added`
           }`,
          [location, contactId, kind, details.campaign_name ?? null, details.campaign_id ?? null, details.ad_name ?? null, details.form_id ?? pending.form_id, when],
        );
      }

      // Tagged so a workflow can answer every ad lead straight away (e.g. with their price link).
      await client.query("insert into tags (location_id, name) values ($1, 'facebook lead') on conflict (location_id, name) do nothing", [
        location,
      ]);
      await client.query(
        `insert into contact_tags (contact_id, tag_id, location_id)
         select $2, t.id, t.location_id from tags t where t.location_id = $1 and t.name = 'facebook lead'
         on conflict do nothing`,
        [location, contactId],
      );

      await client.query(
        "insert into notes (location_id, contact_id, title, body, date_added) values ($1, $2, 'Facebook lead', $3, $4)",
        [location, contactId, noteBody(lead, details), when],
      );
      await fillCustomFields(client, location, contactId, lead.answers);

      let opportunityId: string | null = null;
      if (pending.pipeline_id && pending.pipeline_stage_id) {
        const open = await client.query(
          `select id from opportunities
            where contact_id = $1 and pipeline_id = $2 and status = 'open' and deleted_at is null limit 1`,
          [contactId, pending.pipeline_id],
        );
        opportunityId = open.rows[0]?.id ?? null;
        if (!opportunityId) {
          const name = [lead.firstName, lead.lastName].filter(Boolean).join(" ") || lead.email || lead.phone || "Facebook lead";
          const made = await client.query(
            `insert into opportunities
               (location_id, name, contact_id, pipeline_id, pipeline_stage_id, status, source, created_at)
             values ($1, $2, $3, $4, $5, 'open', 'Facebook lead form', $6) returning id`,
            [location, name, contactId, pending.pipeline_id, pending.pipeline_stage_id, when],
          );
          opportunityId = made.rows[0].id as string;
        }
      }

      await client.query(
        `update facebook_leads
            set status = 'imported', error = null, details = $2, contact_id = $3, opportunity_id = $4,
                form_id = coalesce(form_id, $5), ad_id = coalesce(ad_id, $6), processed_at = now()
          where id = $1`,
        [leadRowId, JSON.stringify(details), contactId, opportunityId, details.form_id ?? null, details.ad_id ?? null],
      );
    });
    return true;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    await db.asSystem((client) =>
      client.query("update facebook_leads set status = 'failed', error = $2, processed_at = now() where id = $1", [
        leadRowId,
        message.slice(0, 500),
      ]),
    );
    if (!(error instanceof FacebookError)) console.error("facebook lead failed", leadRowId, message);
    return false;
  }
}

/**
 * Puts form answers into the contact's custom fields whose name matches the
 * question ("Budget range" fills "Budget Range"). Only empty fields are
 * filled, and only with a value the field accepts, so nothing typed in by
 * the business is overwritten and a choice that is not on the list is skipped.
 */
async function fillCustomFields(client: PoolClient, location: string, contactId: string, answers: MappedLead["answers"]): Promise<void> {
  if (!answers.length) return;
  const fields = await client.query(
    `select id, name, data_type, options from custom_fields
      where location_id = $1 and object_key = 'contact' and not is_folder
        and data_type not in ('FILE_UPLOAD', 'PHONE', 'EMAIL', 'DATE', 'NUMERICAL', 'MONETORY')
        and lower(trim(name)) = any($2::text[])`,
    [location, answers.map(({ question }) => question.trim().toLowerCase())],
  );
  for (const field of fields.rows) {
    const found = answers.find(({ question }) => question.trim().toLowerCase() === String(field.name).trim().toLowerCase());
    if (!found) continue;
    const options: string[] = Array.isArray(field.options) ? field.options.map(String) : [];
    const many = ["CHECKBOX", "MULTIPLE_OPTIONS", "TEXTBOX_LIST"].includes(field.data_type);
    const picked = many ? found.answer.split(/,\s*/) : [found.answer];
    const choice = (value: string) => options.find((option) => option.trim().toLowerCase() === value.trim().toLowerCase());
    let value: string | string[];
    if (["SINGLE_OPTIONS", "RADIO", "CHECKBOX", "MULTIPLE_OPTIONS"].includes(field.data_type)) {
      const matched = picked.map(choice);
      if (matched.some((item) => !item)) continue;
      value = many ? (matched as string[]) : (matched[0] as string);
    } else {
      value = many ? picked : found.answer;
    }
    await client.query(
      `insert into contact_custom_field_values (contact_id, custom_field_id, location_id, value)
       values ($1, $2, $3, $4::jsonb) on conflict (contact_id, custom_field_id) do nothing`,
      [contactId, field.id, location, JSON.stringify(value)],
    );
  }
}

/**
 * Leads saved before the form's questions were read show raw choice keys
 * ("Budget range: o0"). This reads each such lead's form from Meta, rewrites
 * its note with the real questions and answers, and fills matching custom
 * fields. A lead is looked at once; `again` looks again at those where Meta
 * did not share the form last time. Returns how many leads were fixed.
 */
export async function refreshAnswers(db: Db, fetcher: Fetcher, locationId: string | null = null, again = false, limit = 25): Promise<number> {
  const rows = await db.asSystem(async (client) => {
    const result = await client.query(
      `select l.id, l.location_id, l.contact_id, l.details, l.form_id, fc.page_access_token
         from facebook_leads l
         join facebook_connections fc on fc.location_id = l.location_id and fc.page_id = l.page_id
        where l.status = 'imported' and l.details is not null and l.contact_id is not null
          and ($1::uuid is null or l.location_id = $1)
          and (not (l.details ? 'form_questions') or ($2 and jsonb_typeof(l.details -> 'form_questions') <> 'array'))
        order by l.received_at desc limit $3`,
      [locationId, again, limit],
    );
    return result.rows;
  });
  let fixed = 0;
  for (const row of rows) {
    const details = row.details as LeadDetails;
    const { questions, error } = await questionsFor(db, fetcher, row.page_access_token, row.location_id, details.form_id ?? row.form_id);
    const before = noteBody(mapLead(details, null), details);
    const updated: LeadDetails = { ...details, form_questions: questions, form_questions_error: error };
    const lead = mapLead(updated);
    await db.asSystem(async (client) => {
      if (questions) {
        await client.query(
          "update notes set body = $3 where location_id = $1 and contact_id = $2 and title = 'Facebook lead' and body = $4",
          [row.location_id, row.contact_id, noteBody(lead, updated), before],
        );
        await fillCustomFields(client, row.location_id, row.contact_id, lead.answers);
      }
      await client.query("update facebook_leads set details = $2 where id = $1", [row.id, JSON.stringify(updated)]);
    });
    if (questions) fixed++;
  }
  return fixed;
}

export type FormToTeach = {
  formId: string;
  /** Leads from this form whose choices are still shown as keys. */
  leads: number;
  questions: { key: string; label: string; choices: string[]; seen: string[] }[];
};

const CHOICE_KEY = /^o[0-9]{1,3}$/;

/**
 * Forms whose leads came in with bare choice keys because Meta would not
 * share the form, with the questions that need their choices typed in.
 */
export async function listFormsToTeach(db: Db, actor: Actor): Promise<FormToTeach[]> {
  return db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    const leads = await client.query(
      `select coalesce(l.details ->> 'form_id', l.form_id) as form_id, l.details
         from facebook_leads l
        where l.location_id = $1 and l.status = 'imported' and l.details is not null
          and jsonb_typeof(l.details -> 'form_questions') is distinct from 'array'
        order by l.received_at desc limit 200`,
      [actor.locationId],
    );
    const saved = await client.query("select form_id, questions from facebook_forms where location_id = $1", [actor.locationId]);
    const savedByForm = new Map(saved.rows.map((row) => [row.form_id as string, (row.questions ?? []) as FormQuestion[]]));
    const forms = new Map<string, FormToTeach>();
    for (const row of leads.rows) {
      const formId = String(row.form_id ?? "");
      if (!/^[0-9]{1,30}$/.test(formId)) continue;
      const form = forms.get(formId) ?? { formId, leads: 0, questions: [] };
      form.leads++;
      for (const field of (row.details as LeadDetails).field_data ?? []) {
        const key = String(field.name ?? "").trim();
        const values = (field.values ?? []).map((value) => String(value ?? "").trim());
        if (!key || STANDARD[key.toLowerCase()] || !values.some((value) => CHOICE_KEY.test(value))) continue;
        let question = form.questions.find((item) => item.key === key);
        if (!question) {
          const known = savedByForm.get(formId)?.find((item) => item.key === key);
          question = {
            key,
            label: known?.label ?? readable(key),
            choices: (known?.options ?? []).map((option) => String(option.value ?? "")),
            seen: [],
          };
          form.questions.push(question);
        }
        for (const value of values) if (CHOICE_KEY.test(value) && !question.seen.includes(value)) question.seen.push(value);
      }
      forms.set(formId, form);
    }
    for (const form of forms.values()) for (const question of form.questions) question.seen.sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
    return [...forms.values()].filter((form) => form.questions.length);
  });
}

/**
 * Saves a form's choices as typed on the settings screen, in the order the
 * form shows them: the first is "o0", the second "o1" and so on, the way
 * Meta numbers them.
 */
export async function saveFormChoices(
  db: Db,
  actor: Actor,
  formId: string,
  questions: { key: string; label: string; choices: string[] }[],
): Promise<void> {
  if (!/^[0-9]{1,30}$/.test(formId)) throw new FacebookError("That form was not found.");
  const cleaned: FormQuestion[] = questions
    .map((question) => ({
      key: question.key.trim().slice(0, 300),
      label: question.label.trim().slice(0, 300) || readable(question.key.trim()),
      type: "CUSTOM",
      options: question.choices
        .map((choice) => choice.trim().slice(0, 300))
        .filter(Boolean)
        .slice(0, 100)
        .map((value, index) => ({ key: `o${index}`, value })),
    }))
    .filter((question) => question.key && question.options.length);
  if (!cleaned.length) throw new FacebookError("Type the choices, one per line, in the order the form shows them.");
  await db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    await client.query(
      `insert into facebook_forms (location_id, form_id, questions) values ($1, $2, $3)
       on conflict (location_id, form_id) do update set questions = excluded.questions, date_updated = now()`,
      [actor.locationId, formId, JSON.stringify(cleaned)],
    );
  });
}

/** Tries again the leads that are stored but not imported yet. Returns how many came through. */
export async function retryPending(db: Db, fetcher: Fetcher, locationId: string | null = null, limit = 25): Promise<number> {
  const ids = await db.asSystem(async (client) => {
    const rows = await client.query(
      `select id from facebook_leads
        where status <> 'imported' and attempts < $1 and ($2::uuid is null or location_id = $2)
        order by received_at limit $3`,
      [MAX_ATTEMPTS, locationId, limit],
    );
    return rows.rows.map((row) => row.id as string);
  });
  let imported = 0;
  for (const id of ids) if (await processLead(db, fetcher, id)) imported++;
  return imported;
}
