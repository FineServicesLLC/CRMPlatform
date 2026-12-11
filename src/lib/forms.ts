import { createHash, randomBytes } from "node:crypto";
import type { PoolClient, QueryResultRow } from "pg";
import { isId, normalizePhone, type Actor } from "./contacts";
import type { Db } from "./db";

/**
 * Lead forms. The business builds a form and shares its link; whoever fills
 * it in becomes a contact (or tops up the one they already are).
 *
 * Building and reading run as the signed-in person. Taking an answer is
 * system work with no person behind it: everything the public sends is
 * checked here first, and every write is pinned to the form's own business.
 */

export class FormError extends Error {}

export const QUESTION_TYPES = { text: "Short answer", textarea: "Long answer", select: "Pick one" } as const;
export type QuestionType = keyof typeof QUESTION_TYPES;
export type Question = { key: string; label: string; type: QuestionType; options: string[]; required: boolean };

export type Form = {
  id: string;
  slug: string;
  name: string;
  headline: string | null;
  intro: string | null;
  questions: Question[];
  submitLabel: string;
  thanks: string;
  tag: string | null;
  stageId: string | null;
  isActive: boolean;
};
export type FormSummary = Pick<Form, "id" | "slug" | "name" | "isActive"> & { submissions: number; lastAt: Date | null };
export type Submission = {
  id: string;
  contactId: string | null;
  contactName: string | null;
  answers: Record<string, string>;
  dateAdded: Date;
};

export type FormInput = {
  name?: string;
  headline?: string;
  intro?: string;
  submitLabel?: string;
  thanks?: string;
  tag?: string;
  stageId?: string;
  isActive?: boolean;
};

const MAX_QUESTIONS = 12;
const clip = (value: unknown, limit: number) => String(value ?? "").trim().slice(0, limit);
const orNull = (value: string) => value || null;

// The select lists every column a form needs, under the names `toForm` reads.
const SELECT = `select id, slug, name, headline, intro, fields, submit_label, thanks, tag, pipeline_stage_id, is_active from forms`;
const toForm = (row: QueryResultRow): Form => ({
  id: row.id,
  slug: row.slug,
  name: row.name,
  headline: row.headline,
  intro: row.intro,
  questions: row.fields,
  submitLabel: row.submit_label,
  thanks: row.thanks,
  tag: row.tag,
  stageId: row.pipeline_stage_id,
  isActive: row.is_active,
});

async function requireAdmin(client: PoolClient, locationId: string): Promise<void> {
  const result = await client.query("select public.is_location_admin($1) as ok", [locationId]);
  if (!result.rows[0].ok) throw new FormError("Only an admin can change forms.");
}

// ------------------------------------------------------------- building

export async function listForms(db: Db, actor: Actor): Promise<FormSummary[]> {
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select f.id, f.slug, f.name, f.is_active, count(s.id)::int as submissions, max(s.date_added) as last_at
         from forms f left join form_submissions s on s.form_id = f.id
        where f.location_id = $1 group by f.id order by f.date_added, f.id`,
      [actor.locationId],
    );
    return result.rows.map((row) => ({
      id: row.id,
      slug: row.slug,
      name: row.name,
      isActive: row.is_active,
      submissions: row.submissions,
      lastAt: row.last_at,
    }));
  });
}

export async function getForm(db: Db, actor: Actor, id: string): Promise<Form | null> {
  if (!isId(id)) return null;
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(`${SELECT} where id = $1 and location_id = $2`, [id, actor.locationId]);
    return result.rows[0] ? toForm(result.rows[0]) : null;
  });
}

/** Makes a form with the standard name, phone and email boxes and returns its id. */
export async function createForm(db: Db, actor: Actor, rawName: string): Promise<string> {
  const name = clip(rawName, 120);
  if (!name) throw new FormError("Give the form a name.");
  return db.withUser(actor.userId, async (client) => {
    await requireAdmin(client, actor.locationId);
    const result = await client.query(
      "insert into forms (location_id, slug, name, headline) values ($1, $2, $3, $3) returning id",
      // 16 random characters: the link cannot be guessed or counted through.
      [actor.locationId, randomBytes(10).toString("hex").slice(0, 16), name],
    );
    return result.rows[0].id as string;
  });
}

export async function updateForm(db: Db, actor: Actor, id: string, input: FormInput): Promise<void> {
  const name = clip(input.name, 120);
  if (!name) throw new FormError("Give the form a name.");
  if (!isId(id)) throw new FormError("That form was not found.");
  const stageId = clip(input.stageId, 40);
  if (stageId && !isId(stageId)) throw new FormError("Choose a pipeline stage from the list.");
  await db.withUser(actor.userId, async (client) => {
    await requireAdmin(client, actor.locationId);
    if (stageId) {
      const stage = await client.query("select 1 from pipeline_stages where id = $1 and location_id = $2", [
        stageId,
        actor.locationId,
      ]);
      if (!stage.rowCount) throw new FormError("Choose a pipeline stage from the list.");
    }
    const result = await client.query(
      `update forms set name = $3, headline = $4, intro = $5, submit_label = $6, thanks = $7, tag = $8,
              pipeline_stage_id = $9, is_active = $10
        where id = $1 and location_id = $2`,
      [
        id,
        actor.locationId,
        name,
        orNull(clip(input.headline, 160)),
        orNull(clip(input.intro, 1000)),
        clip(input.submitLabel, 40) || "Get my free quote",
        clip(input.thanks, 500) || "Thanks! We got your request and will be in touch shortly.",
        orNull(clip(input.tag, 60).toLowerCase()),
        stageId || null,
        input.isActive !== false,
      ],
    );
    if (!result.rowCount) throw new FormError("That form was not found.");
  });
}

async function changeQuestions(db: Db, actor: Actor, id: string, change: (now: Question[]) => Question[]): Promise<void> {
  if (!isId(id)) throw new FormError("That form was not found.");
  await db.withUser(actor.userId, async (client) => {
    await requireAdmin(client, actor.locationId);
    const found = await client.query("select fields from forms where id = $1 and location_id = $2 for update", [
      id,
      actor.locationId,
    ]);
    if (!found.rowCount) throw new FormError("That form was not found.");
    await client.query("update forms set fields = $2 where id = $1", [id, JSON.stringify(change(found.rows[0].fields))]);
  });
}

export async function addQuestion(
  db: Db,
  actor: Actor,
  id: string,
  input: { label?: string; type?: string; options?: string; required?: boolean },
): Promise<void> {
  const label = clip(input.label, 160);
  if (!label) throw new FormError("Type the question.");
  const type = clip(input.type, 20) as QuestionType;
  if (!(type in QUESTION_TYPES)) throw new FormError("Choose the kind of answer.");
  const options =
    type === "select"
      ? [...new Set(clip(input.options, 1000).split(/[\n,]/).map((option) => option.trim().slice(0, 80)).filter(Boolean))]
      : [];
  if (type === "select" && options.length < 2) throw new FormError("Give at least two choices, separated by commas.");
  await changeQuestions(db, actor, id, (questions) => {
    if (questions.length >= MAX_QUESTIONS) throw new FormError(`A form can have up to ${MAX_QUESTIONS} extra questions.`);
    return [...questions, { key: `q_${randomBytes(4).toString("hex")}`, label, type, options, required: Boolean(input.required) }];
  });
}

export async function removeQuestion(db: Db, actor: Actor, id: string, key: string): Promise<void> {
  await changeQuestions(db, actor, id, (questions) => questions.filter((question) => question.key !== key));
}

export async function deleteForm(db: Db, actor: Actor, id: string): Promise<void> {
  if (!isId(id)) return;
  await db.withUser(actor.userId, (client) =>
    client.query("delete from forms where id = $1 and location_id = $2", [id, actor.locationId]),
  );
}

export async function listSubmissions(db: Db, actor: Actor, formId: string, limit = 50): Promise<Submission[]> {
  if (!isId(formId)) return [];
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      `select s.id, s.contact_id, s.answers, s.date_added,
              coalesce(c.name, c.company_name, c.email::text, c.phone) as contact_name
         from form_submissions s left join contacts c on c.id = s.contact_id
        where s.form_id = $1 and s.location_id = $2 order by s.date_added desc, s.id limit $3`,
      [formId, actor.locationId, limit],
    );
    return result.rows.map((row) => ({
      id: row.id,
      contactId: row.contact_id,
      contactName: row.contact_name,
      answers: row.answers,
      dateAdded: row.date_added,
    }));
  });
}

// ------------------------------------------------------- the public side

export type PublicForm = Pick<Form, "slug" | "headline" | "intro" | "questions" | "submitLabel" | "thanks"> & {
  businessName: string;
};

/** What a visitor is shown. Null when the link is wrong or the form is switched off. */
export async function getPublicForm(db: Db, slug: string): Promise<PublicForm | null> {
  if (!/^[a-z0-9]{8,40}$/.test(slug)) return null;
  return db.asSystem(async (client) => {
    const result = await client.query(
      `select f.slug, f.headline, f.intro, f.fields, f.submit_label, f.thanks, l.name as business_name
         from forms f join locations l on l.id = f.location_id
        where f.slug = $1 and f.is_active`,
      [slug],
    );
    const row = result.rows[0];
    if (!row) return null;
    return {
      slug: row.slug,
      headline: row.headline,
      intro: row.intro,
      questions: row.fields,
      submitLabel: row.submit_label,
      thanks: row.thanks,
      businessName: row.business_name,
    };
  });
}

/** Ad tracking a link can carry, kept with the answer under a plain label. */
const TRACKING: Record<string, string> = {
  utm_source: "Ad source",
  utm_medium: "Ad medium",
  utm_campaign: "Ad campaign",
  utm_content: "Ad",
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** At most this many answers from one sender to one form in ten minutes. */
const SENDER_LIMIT = 5;
/** And this many to one form in an hour, whoever sends them. */
const FORM_LIMIT = 120;

export type Answer = { ok: true; thanks: string } | { ok: false; error: string };

/**
 * Takes one filled-in form from the public. `values` is whatever the browser
 * sent; `sender` is the visitor's network address, used only as a one-way
 * fingerprint to slow floods; `salt` keeps that fingerprint meaningless
 * outside this app.
 */
export async function submitForm(
  db: Db,
  slug: string,
  values: Record<string, string>,
  context: { sender: string; salt: string; now?: Date },
): Promise<Answer> {
  const refuse = (error: string): Answer => ({ ok: false, error });
  if (!/^[a-z0-9]{8,40}$/.test(slug)) return refuse("This form is not available.");
  const now = context.now ?? new Date();

  const firstName = clip(values.firstName, 80);
  const lastName = clip(values.lastName, 80);
  const emailTyped = clip(values.email, 200).toLowerCase();
  const phoneTyped = clip(values.phone, 40);
  if (!firstName) return refuse("Please tell us your name.");
  if (!emailTyped && !phoneTyped) return refuse("Please give a phone number or an email so we can reach you.");
  if (emailTyped && !EMAIL.test(emailTyped)) return refuse("That email address does not look right.");
  const phone = phoneTyped ? normalizePhone(phoneTyped) : null;
  if (phoneTyped && !phone) return refuse("That phone number does not look right. Use all 10 digits.");
  const email = emailTyped || null;
  const senderHash = createHash("sha256").update(`${context.salt}:${context.sender}`).digest("hex").slice(0, 32);

  return db.asSystem(async (client): Promise<Answer> => {
    const found = await client.query(
      `select f.id, f.location_id, f.name, f.fields, f.thanks, f.tag, f.pipeline_stage_id, s.pipeline_id
         from forms f left join pipeline_stages s on s.id = f.pipeline_stage_id and s.location_id = f.location_id
        where f.slug = $1 and f.is_active`,
      [slug],
    );
    const form = found.rows[0];
    if (!form) return refuse("This form is not available.");
    const location = form.location_id as string;

    // A filled-in hidden box means a robot. It is told "thanks" and nothing is kept.
    if (clip(values.website, 10)) return { ok: true, thanks: form.thanks };

    const answers: Record<string, string> = {};
    for (const question of form.fields as Question[]) {
      const answer = clip(values[question.key], question.type === "textarea" ? 2000 : 300);
      if (!answer) {
        if (question.required) return refuse(`Please answer: ${question.label}`);
        continue;
      }
      if (question.type === "select" && !question.options.includes(answer)) {
        return refuse(`Please pick one of the choices for: ${question.label}`);
      }
      answers[question.label] = answer;
    }
    if (values.textOk === "on") answers["OK to text"] = "Yes";

    // Sent from a landing page: say which one, and which ad, if the link said.
    let pageName: string | null = null;
    const via = clip(values.via, 40);
    if (/^[a-z0-9]{8,40}$/.test(via)) {
      const page = await client.query("select name from site_pages where slug = $1 and location_id = $2", [via, location]);
      pageName = page.rows[0]?.name ?? null;
      if (pageName) answers["Landing page"] = pageName;
    }
    for (const [key, label] of Object.entries(TRACKING)) {
      const value = clip(values[key], 150);
      if (value) answers[label] = value;
    }

    // One at a time per form, so the limits and the "same person?" check hold.
    await client.query("select pg_advisory_xact_lock(hashtext('forms'), hashtext($1))", [form.id]);
    const recent = await client.query(
      `select count(*) filter (where sender_hash = $2 and date_added > $3::timestamptz - interval '10 minutes')::int as sender,
              count(*) filter (where date_added > $3::timestamptz - interval '1 hour')::int as everyone
         from form_submissions where form_id = $1`,
      [form.id, senderHash, now],
    );
    if (recent.rows[0].sender >= SENDER_LIMIT || recent.rows[0].everyone >= FORM_LIMIT) {
      return refuse("Too many requests just now. Please try again in a few minutes, or call us.");
    }

    const match = await client.query(
      `select id from contacts
        where location_id = $1 and deleted_at is null
          and (($2::citext is not null and email = $2::citext) or ($3::text is not null and phone = $3))
        order by (phone = $3) desc nulls last, date_added limit 1`,
      [location, email, phone],
    );
    let contactId = match.rows[0]?.id as string | undefined;
    const source = pageName ? `Page: ${pageName}` : `Form: ${form.name}`;
    if (contactId) {
      // Fill gaps only: what the business already has wins over the form.
      await client.query(
        `update contacts set first_name = coalesce(first_name, $2), last_name = coalesce(last_name, $3),
                email = coalesce(email, $4), phone = coalesce(phone, $5), last_activity = $6
          where id = $1`,
        [contactId, firstName, orNull(lastName), email, phone, now],
      );
    } else {
      const inserted = await client.query(
        `insert into contacts (location_id, first_name, last_name, email, phone, type, source, date_added, last_activity)
         values ($1, $2, $3, $4, $5, 'lead', $6, $7, $7) returning id`,
        [location, firstName, orNull(lastName), email, phone, source, now],
      );
      contactId = inserted.rows[0].id as string;
    }

    const lines = Object.entries(answers).map(([label, answer]) => `${label}: ${answer}`);
    await client.query("insert into notes (location_id, contact_id, title, body, date_added) values ($1, $2, $3, $4, $5)", [
      location,
      contactId,
      source,
      [`Filled in "${form.name}".`, ...lines].join("\n"),
      now,
    ]);

    if (form.tag) {
      await client.query("insert into tags (location_id, name) values ($1, $2) on conflict (location_id, name) do nothing", [
        location,
        form.tag,
      ]);
      await client.query(
        `insert into contact_tags (contact_id, tag_id, location_id)
         select $2, t.id, t.location_id from tags t where t.location_id = $1 and t.name = $3
         on conflict do nothing`,
        [location, contactId, form.tag],
      );
    }

    if (form.pipeline_stage_id && form.pipeline_id) {
      const open = await client.query(
        `select 1 from opportunities
          where contact_id = $1 and pipeline_id = $2 and status = 'open' and deleted_at is null limit 1`,
        [contactId, form.pipeline_id],
      );
      if (!open.rowCount) {
        await client.query(
          `insert into opportunities (location_id, name, contact_id, pipeline_id, pipeline_stage_id, status, source, created_at)
           values ($1, $2, $3, $4, $5, 'open', $6, $7)`,
          [location, [firstName, lastName].filter(Boolean).join(" "), contactId, form.pipeline_id, form.pipeline_stage_id, source, now],
        );
      }
    }

    await client.query(
      "insert into form_submissions (location_id, form_id, contact_id, answers, sender_hash, date_added) values ($1, $2, $3, $4, $5, $6)",
      [location, form.id, contactId, JSON.stringify({ Name: [firstName, lastName].filter(Boolean).join(" "), ...(phone && { Phone: phone }), ...(email && { Email: email }), ...answers }), senderHash, now],
    );
    return { ok: true, thanks: form.thanks };
  });
}
