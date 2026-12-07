import type { PoolClient } from "pg";
import type { Actor } from "./contacts";
import type { Sender } from "./conversations";
import type { Db } from "./db";

/**
 * The owner's own mailbox and calendar, on Google or Microsoft.
 *
 * The business signs in once and allows two things: sending email as that
 * mailbox, and keeping appointments on its calendar. Only a refresh token is
 * kept, in a table no signed-in user can read. Reading the mailbox is never
 * asked for.
 */

export class MailboxError extends Error {}

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
export type Provider = "google" | "microsoft";

type ProviderSetup = {
  label: string;
  /** What the person sees it called. */
  mail: string;
  calendar: string;
  authorize: string;
  token: string;
  scopes: string[];
  /** Extra parameters the sign-in address needs to hand back a lasting token. */
  extra: Record<string, string>;
  idEnv: string;
  secretEnv: string;
};

export const PROVIDERS: Record<Provider, ProviderSetup> = {
  google: {
    label: "Google",
    mail: "Gmail",
    calendar: "Google Calendar",
    authorize: "https://accounts.google.com/o/oauth2/v2/auth",
    token: "https://oauth2.googleapis.com/token",
    scopes: ["openid", "email", "https://www.googleapis.com/auth/gmail.send", "https://www.googleapis.com/auth/calendar.events"],
    extra: { access_type: "offline", prompt: "consent" },
    idEnv: "GOOGLE_CLIENT_ID",
    secretEnv: "GOOGLE_CLIENT_SECRET",
  },
  microsoft: {
    label: "Microsoft",
    mail: "Outlook",
    calendar: "Outlook calendar",
    authorize: "https://login.microsoftonline.com/common/oauth2/v2.0/authorize",
    token: "https://login.microsoftonline.com/common/oauth2/v2.0/token",
    scopes: ["openid", "email", "offline_access", "User.Read", "Mail.Send", "Calendars.ReadWrite"],
    extra: { response_mode: "query", prompt: "select_account" },
    idEnv: "MICROSOFT_CLIENT_ID",
    secretEnv: "MICROSOFT_CLIENT_SECRET",
  },
};

export const isProvider = (value: string): value is Provider => value === "google" || value === "microsoft";

type AppKeys = { id: string; secret: string };

/** This site's own sign-in app with the provider, from the host's settings. */
export function appKeys(provider: Provider, env: Record<string, string | undefined> = process.env): AppKeys | null {
  const setup = PROVIDERS[provider];
  const id = env[setup.idEnv]?.trim();
  const secret = env[setup.secretEnv]?.trim();
  return id && secret ? { id, secret } : null;
}

export const STATE_COOKIE = "mailbox_oauth_state";
export const callbackUrl = (siteBase: string, provider: Provider) => `${siteBase}/api/mailbox/${provider}/callback`;

/** Where to send the person so the provider can ask them to allow the connection. */
export function signInUrl(provider: Provider, keys: AppKeys, redirectUri: string, state: string): string {
  const setup = PROVIDERS[provider];
  const params = new URLSearchParams({
    client_id: keys.id,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: setup.scopes.join(" "),
    state,
    ...setup.extra,
  });
  return `${setup.authorize}?${params}`;
}

type Tokens = { access_token: string; refresh_token?: string; id_token?: string; scope?: string };

async function tokenCall(provider: Provider, keys: AppKeys, fields: Record<string, string>, fetcher: Fetcher): Promise<Tokens> {
  // The app's secret travels in the body of a POST, never in an address.
  const response = await fetcher(PROVIDERS[provider].token, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: keys.id, client_secret: keys.secret, ...fields }).toString(),
  });
  const body = (await response.json().catch(() => null)) as (Tokens & { error?: unknown; error_description?: unknown }) | null;
  if (!response.ok || typeof body?.access_token !== "string") {
    const code = typeof body?.error === "string" ? body.error : "";
    if (code === "invalid_grant") {
      throw new MailboxError(`${PROVIDERS[provider].label} says the connection has ended. Connect it again in Settings, Integrations.`);
    }
    const why = typeof body?.error_description === "string" ? body.error_description : code || `status ${response.status}`;
    throw new MailboxError(`${PROVIDERS[provider].label} did not accept the sign-in: ${why.slice(0, 200)}`);
  }
  return body;
}

/** The email address inside the identity token the provider just handed over. */
function emailFromIdToken(token: string | undefined): string {
  try {
    const claims = JSON.parse(Buffer.from((token ?? "").split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
    const email = [claims.email, claims.preferred_username].find((value) => typeof value === "string" && /^[^\s@]+@[^\s@]+$/.test(value));
    return typeof email === "string" ? email.toLowerCase() : "";
  } catch {
    return "";
  }
}

async function requireAdmin(client: PoolClient, actor: Actor): Promise<void> {
  const row = await client.query(
    "select 1 from location_users where location_id = $1 and user_id = $2 and role = 'admin'",
    [actor.locationId, actor.userId],
  );
  if (!row.rowCount) throw new MailboxError("Only an admin can connect a mailbox.");
}

/**
 * Finishes the sign-in: trades the one-time code for a lasting token and
 * saves the mailbox for the business, replacing any earlier one.
 */
export async function completeSignIn(
  db: Db,
  actor: Actor,
  provider: Provider,
  input: { code: string; redirectUri: string; keys: AppKeys },
  fetcher: Fetcher,
): Promise<string> {
  if (!input.code) throw new MailboxError(`${PROVIDERS[provider].label} did not send a sign-in code. Try again.`);
  await db.asSystem((client) => requireAdmin(client, actor));
  const tokens = await tokenCall(provider, input.keys, { grant_type: "authorization_code", code: input.code, redirect_uri: input.redirectUri }, fetcher);
  if (!tokens.refresh_token) {
    throw new MailboxError(`${PROVIDERS[provider].label} did not give lasting access. Connect again and allow everything it asks for.`);
  }
  // Google lists what was really allowed; a person can untick a box.
  if (provider === "google" && tokens.scope && !tokens.scope.includes("gmail.send")) {
    throw new MailboxError("Sending email was not allowed. Connect again and tick the box for sending email.");
  }
  const email = emailFromIdToken(tokens.id_token);
  if (!email) throw new MailboxError(`${PROVIDERS[provider].label} did not say which mailbox this is. Try again.`);
  const calendar = provider !== "google" || !tokens.scope || tokens.scope.includes("calendar.events");
  await db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    await client.query(
      `insert into mailbox_connections (location_id, provider, email, refresh_token, calendar_sync, connected_by)
       values ($1, $2, $3, $4, $5, $6)
       on conflict (location_id) do update set
         provider = excluded.provider, email = excluded.email, refresh_token = excluded.refresh_token,
         calendar_sync = excluded.calendar_sync, connected_by = excluded.connected_by`,
      [actor.locationId, provider, email, tokens.refresh_token, calendar, actor.userId],
    );
  });
  return email;
}

export async function disconnectMailbox(db: Db, actor: Actor): Promise<void> {
  await db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    await client.query("delete from mailbox_connections where location_id = $1", [actor.locationId]);
  });
}

export async function setCalendarSync(db: Db, actor: Actor, on: boolean): Promise<void> {
  await db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    await client.query("update mailbox_connections set calendar_sync = $2 where location_id = $1", [actor.locationId, on]);
  });
}

export type MailboxInfo = { provider: Provider; email: string; calendarSync: boolean };

/** The connected mailbox, for any member's screens. Never includes the token. */
export async function getMailbox(db: Db, locationId: string): Promise<MailboxInfo | null> {
  return db.asSystem(async (client) => {
    const row = await client.query("select provider, email, calendar_sync from mailbox_connections where location_id = $1", [locationId]);
    return row.rows[0] ? { provider: row.rows[0].provider, email: row.rows[0].email, calendarSync: row.rows[0].calendar_sync } : null;
  });
}

// ------------------------------------------------------------ acting as it

export type Mailbox = {
  provider: Provider;
  email: string;
  calendarSync: boolean;
  /** Calls the provider's API as the mailbox, with a fresh access token. */
  call: (url: string, init?: RequestInit) => Promise<Response>;
};

const defaultFetcher: Fetcher = (url, init) => fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(8000) });

/** The business's mailbox, ready to act with, or null when none is connected or usable. */
export async function loadMailbox(
  client: PoolClient,
  locationId: string,
  fetcher: Fetcher = defaultFetcher,
  env: Record<string, string | undefined> = process.env,
): Promise<Mailbox | null> {
  const row = await client.query(
    "select provider, email, refresh_token, calendar_sync from mailbox_connections where location_id = $1",
    [locationId],
  );
  const stored = row.rows[0] as { provider: Provider; email: string; refresh_token: string; calendar_sync: boolean } | undefined;
  if (!stored) return null;
  const keys = appKeys(stored.provider, env);
  if (!keys) return null;
  let access: Promise<string> | null = null;
  const token = () =>
    (access ??= tokenCall(stored.provider, keys, { grant_type: "refresh_token", refresh_token: stored.refresh_token }, fetcher).then(
      (tokens) => tokens.access_token,
    ));
  return {
    provider: stored.provider,
    email: stored.email,
    calendarSync: stored.calendar_sync,
    call: async (url, init) =>
      fetcher(url, { ...init, headers: { ...(init?.headers as Record<string, string> | undefined), authorization: `Bearer ${await token()}` } }),
  };
}

export const mailboxFor = (db: Db, locationId: string, fetcher: Fetcher = defaultFetcher, env: Record<string, string | undefined> = process.env) =>
  db.asSystem((client) => loadMailbox(client, locationId, fetcher, env));

async function problem(mailbox: Mailbox, response: Response): Promise<string> {
  const body = (await response.json().catch(() => null)) as { error?: { message?: unknown } } | null;
  const said = typeof body?.error?.message === "string" ? body.error.message : `status ${response.status}`;
  if (response.status === 401 || response.status === 403) {
    return `${PROVIDERS[mailbox.provider].label} refused: ${said.slice(0, 200)}. Reconnect the mailbox in Settings, Integrations.`;
  }
  return `${PROVIDERS[mailbox.provider].label} answered with an error: ${said.slice(0, 200)}`;
}

/** Header text that is not plain ASCII is wrapped the way mail expects. */
const headerText = (value: string) =>
  /^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value, "utf8").toString("base64")}?=`;
const oneLine = (value: string) => value.replace(/[\r\n]+/g, " ").trim();

/** A plain-text email, written out the way mail travels. */
export function buildMime(message: { from: string; fromName: string; to: string; subject: string; body: string }): string {
  const name = oneLine(message.fromName).replace(/["\\<>]/g, "");
  const lines = [
    `From: ${name ? `"${headerText(name)}" ` : ""}<${oneLine(message.from)}>`,
    `To: <${oneLine(message.to)}>`,
    `Subject: ${headerText(oneLine(message.subject))}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
    "",
    (Buffer.from(message.body.replace(/\r?\n/g, "\r\n"), "utf8").toString("base64").match(/.{1,76}/g) ?? []).join("\r\n"),
  ];
  return lines.join("\r\n");
}

/** Sends email as the owner's own mailbox. Replies come back to that mailbox. */
export function mailboxSender(mailbox: Mailbox, businessName: string): Sender {
  return {
    provider: mailbox.provider === "google" ? "gmail" : "outlook",
    from: mailbox.email,
    send: async ({ to, subject, body }) => {
      if (mailbox.provider === "google") {
        const raw = Buffer.from(buildMime({ from: mailbox.email, fromName: businessName, to, subject: subject ?? "", body }), "utf8").toString("base64url");
        const response = await mailbox.call("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ raw }),
        });
        if (!response.ok) throw new Error(await problem(mailbox, response));
        const sent = (await response.json().catch(() => null)) as { id?: unknown } | null;
        if (typeof sent?.id !== "string") throw new Error("Gmail accepted the email but gave no receipt.");
        return { id: sent.id };
      }
      const response = await mailbox.call("https://graph.microsoft.com/v1.0/me/sendMail", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          message: { subject: subject ?? "", body: { contentType: "Text", content: body }, toRecipients: [{ emailAddress: { address: to } }] },
          saveToSentItems: true,
        }),
      });
      if (response.status !== 202) throw new Error(await problem(mailbox, response));
      // Outlook gives no receipt number, so one is made here to tell sends apart.
      return { id: `outlook-${crypto.randomUUID()}` };
    },
  };
}

// --------------------------------------------------------------- calendar

export type EventInput = { title: string; notes: string | null; address: string | null; start: Date; end: Date };
export type OutsideEvent = { id: string; title: string; start: Date; end: Date; allDay: boolean; link: string | null };

const GOOGLE_EVENTS = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const GRAPH = "https://graph.microsoft.com/v1.0/me";
// Microsoft takes a clock time plus a zone name; UTC keeps it exact.
const graphTime = (when: Date) => ({ dateTime: when.toISOString().slice(0, 19), timeZone: "UTC" });

function eventBody(provider: Provider, event: EventInput) {
  if (provider === "google") {
    return {
      summary: event.title,
      description: event.notes ?? "",
      location: event.address ?? "",
      start: { dateTime: event.start.toISOString() },
      end: { dateTime: event.end.toISOString() },
    };
  }
  return {
    subject: event.title,
    body: { contentType: "Text", content: event.notes ?? "" },
    location: { displayName: event.address ?? "" },
    start: graphTime(event.start),
    end: graphTime(event.end),
  };
}

/** Puts an appointment on the connected calendar, or updates its copy. Returns the copy's id. */
export async function saveEvent(mailbox: Mailbox, event: EventInput, existingId: string | null): Promise<string> {
  const google = mailbox.provider === "google";
  const base = google ? `${GOOGLE_EVENTS}?sendUpdates=none` : `${GRAPH}/events`;
  const one = (id: string) => (google ? `${GOOGLE_EVENTS}/${encodeURIComponent(id)}?sendUpdates=none` : `${GRAPH}/events/${encodeURIComponent(id)}`);
  const init = (method: string) => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(eventBody(mailbox.provider, event)) });
  let response = existingId ? await mailbox.call(one(existingId), init("PATCH")) : await mailbox.call(base, init("POST"));
  // The copy was removed on the calendar's side: make a fresh one.
  if (existingId && (response.status === 404 || response.status === 410)) response = await mailbox.call(base, init("POST"));
  if (!response.ok) throw new MailboxError(await problem(mailbox, response));
  const saved = (await response.json().catch(() => null)) as { id?: unknown } | null;
  if (typeof saved?.id !== "string") throw new MailboxError("The calendar accepted the appointment but gave no id.");
  return saved.id;
}

export async function removeEvent(mailbox: Mailbox, id: string): Promise<void> {
  const url =
    mailbox.provider === "google" ? `${GOOGLE_EVENTS}/${encodeURIComponent(id)}?sendUpdates=none` : `${GRAPH}/events/${encodeURIComponent(id)}`;
  const response = await mailbox.call(url, { method: "DELETE" });
  // Already gone counts as removed.
  if (!response.ok && response.status !== 404 && response.status !== 410) throw new MailboxError(await problem(mailbox, response));
}

/** What is already on the connected calendar in a stretch of time. */
export async function listEvents(mailbox: Mailbox, range: { from: Date; to: Date }): Promise<OutsideEvent[]> {
  if (mailbox.provider === "google") {
    const params = new URLSearchParams({
      timeMin: range.from.toISOString(),
      timeMax: range.to.toISOString(),
      singleEvents: "true",
      orderBy: "startTime",
      maxResults: "250",
    });
    const response = await mailbox.call(`${GOOGLE_EVENTS}?${params}`);
    if (!response.ok) throw new MailboxError(await problem(mailbox, response));
    const body = (await response.json().catch(() => null)) as { items?: unknown } | null;
    const items = Array.isArray(body?.items) ? (body.items as Record<string, unknown>[]) : [];
    return items.flatMap((item) => {
      const start = item.start as { dateTime?: string; date?: string } | undefined;
      const end = item.end as { dateTime?: string; date?: string } | undefined;
      const from = new Date(start?.dateTime ?? `${start?.date}T00:00:00Z`);
      const to = new Date(end?.dateTime ?? `${end?.date}T00:00:00Z`);
      if (typeof item.id !== "string" || item.status === "cancelled" || Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return [];
      return [{
        id: item.id,
        title: typeof item.summary === "string" && item.summary ? item.summary.slice(0, 200) : "Busy",
        start: from,
        end: to,
        allDay: !start?.dateTime,
        link: typeof item.htmlLink === "string" ? item.htmlLink : null,
      }];
    });
  }
  const params = new URLSearchParams({ startDateTime: range.from.toISOString(), endDateTime: range.to.toISOString(), $top: "250" });
  const response = await mailbox.call(`${GRAPH}/calendarView?${params}`, { headers: { prefer: 'outlook.timezone="UTC"' } });
  if (!response.ok) throw new MailboxError(await problem(mailbox, response));
  const body = (await response.json().catch(() => null)) as { value?: unknown } | null;
  const items = Array.isArray(body?.value) ? (body.value as Record<string, unknown>[]) : [];
  return items.flatMap((item) => {
    const from = new Date(`${((item.start as { dateTime?: string } | undefined)?.dateTime ?? "").slice(0, 19)}Z`);
    const to = new Date(`${((item.end as { dateTime?: string } | undefined)?.dateTime ?? "").slice(0, 19)}Z`);
    if (typeof item.id !== "string" || item.isCancelled === true || Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) return [];
    return [{
      id: item.id,
      title: typeof item.subject === "string" && item.subject ? item.subject.slice(0, 200) : "Busy",
      start: from,
      end: to,
      allDay: item.isAllDay === true,
      link: typeof item.webLink === "string" ? item.webLink : null,
    }];
  });
}
