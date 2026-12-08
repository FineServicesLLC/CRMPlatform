import type { PoolClient } from "pg";
import type { Actor } from "./contacts";
import type { Db } from "./db";

/**
 * The business's Google Business Profile, shown on Reputation: star rating,
 * review count, the latest reviews and how many people saw the profile,
 * called, asked for directions or opened the website.
 *
 * The owner signs in with Google once. This only ever reads; it never
 * changes the profile or answers a review.
 */

export class ProfileError extends Error {}

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
type AppKeys = { id: string; secret: string };

export const PROFILE_SCOPE = "https://www.googleapis.com/auth/business.manage";
export const PROFILE_STATE_COOKIE = "google_profile_state";
export const profileCallbackUrl = (siteBase: string) => `${siteBase}/api/google-profile/callback`;
/** How many days of activity are added up. */
export const ACTIVITY_DAYS = 30;
/** Numbers older than this are read again by the timer. */
export const STALE_MS = 6 * 60 * 60 * 1000;

const TOKEN = "https://oauth2.googleapis.com/token";
const ACCOUNTS = "https://mybusinessaccountmanagement.googleapis.com/v1/accounts";
const INFO = "https://mybusinessbusinessinformation.googleapis.com/v1";
const REVIEWS = "https://mybusiness.googleapis.com/v4";
const PERFORMANCE = "https://businessprofileperformance.googleapis.com/v1";

const NOT_APPROVED =
  "Google has not switched on Business Profile data for this site yet. Google approves each site by hand, which can take up to two weeks. Nothing is wrong with your profile.";

/** Where to send the owner so Google can ask them to allow reading their profile. */
export function profileSignInUrl(keys: AppKeys, redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    client_id: keys.id,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: PROFILE_SCOPE,
    state,
    access_type: "offline",
    prompt: "consent",
    include_granted_scopes: "true",
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

type Json = Record<string, unknown>;
const text = (value: unknown) => (typeof value === "string" ? value : "");

async function tokenCall(keys: AppKeys, fields: Record<string, string>, fetcher: Fetcher): Promise<{ access: string; refresh: string; scope: string }> {
  const response = await fetcher(TOKEN, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: keys.id, client_secret: keys.secret, ...fields }).toString(),
  });
  const body = ((await response.json().catch(() => null)) ?? {}) as Json;
  if (!response.ok || !text(body.access_token)) {
    if (body.error === "invalid_grant") throw new ProfileError("Google says the connection has ended. Connect your Google profile again.");
    throw new ProfileError(`Google did not accept the sign-in: ${(text(body.error_description) || text(body.error) || `status ${response.status}`).slice(0, 200)}`);
  }
  return { access: text(body.access_token), refresh: text(body.refresh_token), scope: text(body.scope) };
}

async function read(fetcher: Fetcher, access: string, url: string): Promise<Json> {
  const response = await fetcher(url, { headers: { Authorization: `Bearer ${access}` } });
  const body = ((await response.json().catch(() => null)) ?? {}) as Json;
  if (response.ok) return body;
  const error = (body.error ?? {}) as Json;
  const said = text(error.message);
  // A site Google has not approved yet has a quota of zero, or the service is off for its project.
  if (response.status === 429 || (response.status === 403 && /quota|has not been used|is disabled|not enabled/i.test(said))) throw new ProfileError(NOT_APPROVED);
  if (response.status === 401) throw new ProfileError("Google says the connection has ended. Connect your Google profile again.");
  if (response.status === 403) throw new ProfileError("Google says this sign-in may not see that profile. Sign in with the Google account that owns or manages it.");
  throw new ProfileError(`Google did not answer as expected: ${(said || `status ${response.status}`).slice(0, 200)}`);
}

export type Choice = { account: string; name: string; title: string };

const ACCOUNT_NAME = /^accounts\/[A-Za-z0-9_-]{1,60}$/;
const PROFILE_NAME = /^locations\/[A-Za-z0-9_-]{1,60}$/;

/** Every profile the signed-in Google account owns or manages. */
async function listChoices(fetcher: Fetcher, access: string): Promise<Choice[]> {
  const accounts = await read(fetcher, access, `${ACCOUNTS}?pageSize=20`);
  const found: Choice[] = [];
  for (const account of Array.isArray(accounts.accounts) ? (accounts.accounts as Json[]) : []) {
    const accountName = text(account.name);
    if (!ACCOUNT_NAME.test(accountName)) continue;
    const places = await read(fetcher, access, `${INFO}/${accountName}/locations?readMask=name,title&pageSize=100`);
    for (const place of Array.isArray(places.locations) ? (places.locations as Json[]) : []) {
      const name = text(place.name);
      if (PROFILE_NAME.test(name)) found.push({ account: accountName, name, title: text(place.title).slice(0, 200) || "Business profile" });
    }
  }
  return found.slice(0, 50);
}

async function requireAdmin(client: PoolClient, actor: Actor): Promise<void> {
  const row = await client.query("select 1 from location_users where location_id = $1 and user_id = $2 and role = 'admin'", [
    actor.locationId,
    actor.userId,
  ]);
  if (!row.rowCount) throw new ProfileError("Only an admin can connect the Google profile.");
}

async function saveChoices(db: Db, locationId: string, choices: Choice[]): Promise<void> {
  const only = choices.length === 1 ? choices[0] : null;
  await db.asSystem((client) =>
    client.query(
      `update google_profiles set choices = $2::jsonb, account_name = $3, profile_name = $4, title = $5, last_error = $6,
              snapshot = null, fetched_at = null
        where location_id = $1`,
      [
        locationId,
        JSON.stringify(only ? [] : choices),
        only?.account ?? null,
        only?.name ?? null,
        only?.title ?? null,
        choices.length ? null : "That Google account does not own or manage a Business Profile. Sign in with the one that does.",
      ],
    ),
  );
}

/**
 * Finishes the Google sign-in: keeps the lasting sign-in, then finds the
 * owner's profile. With one profile it is picked for them; with several they
 * choose on the Reputation page.
 */
export async function completeProfileSignIn(
  db: Db,
  actor: Actor,
  input: { code: string; redirectUri: string; keys: AppKeys },
  fetcher: Fetcher,
  now: Date = new Date(),
): Promise<void> {
  await db.asSystem((client) => requireAdmin(client, actor));
  const tokens = await tokenCall(input.keys, { grant_type: "authorization_code", code: input.code, redirect_uri: input.redirectUri }, fetcher);
  if (!tokens.refresh) throw new ProfileError("Google did not give lasting access. Connect again and allow what it asks for.");
  if (tokens.scope && !tokens.scope.includes("business.manage")) {
    throw new ProfileError("Seeing your Business Profile was not allowed. Connect again and tick the box for it.");
  }
  await db.asSystem((client) =>
    client.query(
      `insert into google_profiles (location_id, refresh_token, connected_by) values ($1, $2, $3)
       on conflict (location_id) do update set refresh_token = excluded.refresh_token, connected_by = excluded.connected_by,
         account_name = null, profile_name = null, title = null, choices = '[]', snapshot = null, fetched_at = null, last_error = null`,
      [actor.locationId, tokens.refresh, actor.userId],
    ),
  );
  await findProfiles(db, actor.locationId, input.keys, fetcher, tokens.access);
  await refreshProfile(db, actor.locationId, input.keys, fetcher, now, tokens.access);
}

async function noteError(db: Db, locationId: string, error: unknown): Promise<void> {
  if (!(error instanceof ProfileError)) throw error;
  await db.asSystem((client) => client.query("update google_profiles set last_error = $2 where location_id = $1", [locationId, error.message.slice(0, 400)]));
}

async function findProfiles(db: Db, locationId: string, keys: AppKeys, fetcher: Fetcher, access?: string): Promise<void> {
  try {
    const row = await db.asSystem((client) => client.query("select refresh_token from google_profiles where location_id = $1", [locationId]));
    if (!row.rows[0]) return;
    const token = access ?? (await tokenCall(keys, { grant_type: "refresh_token", refresh_token: row.rows[0].refresh_token }, fetcher)).access;
    await saveChoices(db, locationId, await listChoices(fetcher, token));
  } catch (error) {
    await noteError(db, locationId, error);
  }
}

/** The owner picks which of their profiles to show. */
export async function chooseProfile(db: Db, actor: Actor, name: string): Promise<void> {
  await db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    const row = await client.query("select choices from google_profiles where location_id = $1 for update", [actor.locationId]);
    const picked = ((row.rows[0]?.choices ?? []) as Choice[]).find((choice) => choice.name === name);
    if (!picked) throw new ProfileError("That profile is not in the list. Press Check again.");
    await client.query(
      "update google_profiles set account_name = $2, profile_name = $3, title = $4, choices = '[]', snapshot = null, fetched_at = null, last_error = null where location_id = $1",
      [actor.locationId, picked.account, picked.name, picked.title],
    );
  });
}

export async function disconnectProfile(db: Db, actor: Actor): Promise<void> {
  await db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    await client.query("delete from google_profiles where location_id = $1", [actor.locationId]);
  });
}

export type Review = { id: string; name: string; stars: number; comment: string; at: string; reply: string | null; replyUrl: string | null };
export type Snapshot = {
  rating: number | null;
  reviewCount: number;
  reviews: Review[];
  /** Null when Google gave reviews but not activity. */
  activity: { views: number; calls: number; website: number; directions: number; from: string; to: string } | null;
};

const STARS: Record<string, number> = { ONE: 1, TWO: 2, THREE: 3, FOUR: 4, FIVE: 5 };
const VIEW_METRICS = ["BUSINESS_IMPRESSIONS_DESKTOP_MAPS", "BUSINESS_IMPRESSIONS_DESKTOP_SEARCH", "BUSINESS_IMPRESSIONS_MOBILE_MAPS", "BUSINESS_IMPRESSIONS_MOBILE_SEARCH"];
const METRICS = [...VIEW_METRICS, "CALL_CLICKS", "WEBSITE_CLICKS", "BUSINESS_DIRECTION_REQUESTS"];

function toReview(raw: Json): Review | null {
  const id = text(raw.reviewId);
  const stars = STARS[text(raw.starRating)];
  if (!id || !stars) return null;
  const reviewer = (raw.reviewer ?? {}) as Json;
  const reply = (raw.reviewReply ?? {}) as Json;
  const replyUrl = text(raw.reviewReplyUrl);
  return {
    id: id.slice(0, 200),
    name: reviewer.isAnonymous === true ? "A Google user" : text(reviewer.displayName).slice(0, 80) || "A Google user",
    stars,
    comment: text(raw.comment).slice(0, 2000),
    at: text(raw.updateTime) || text(raw.createTime),
    reply: text(reply.comment).slice(0, 2000) || null,
    replyUrl: /^https:\/\/[a-z0-9.-]*google\.com\//.test(replyUrl) ? replyUrl.slice(0, 500) : null,
  };
}

const day = (date: Date) => ({ year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() });
const iso = (date: Date) => date.toISOString().slice(0, 10);

function activityUrl(profileName: string, from: Date, to: Date): string {
  const params = new URLSearchParams();
  for (const metric of METRICS) params.append("dailyMetrics", metric);
  for (const [edge, date] of [["start_date", from], ["end_date", to]] as const) {
    for (const [part, value] of Object.entries(day(date))) params.set(`dailyRange.${edge}.${part}`, String(value));
  }
  return `${PERFORMANCE}/${profileName}:fetchMultiDailyMetricsTimeSeries?${params}`;
}

/** Adds up each metric's days. Google leaves a day's value out when it is zero. */
function sumActivity(body: Json): Record<string, number> {
  const totals: Record<string, number> = {};
  for (const group of Array.isArray(body.multiDailyMetricTimeSeries) ? (body.multiDailyMetricTimeSeries as Json[]) : []) {
    for (const series of Array.isArray(group.dailyMetricTimeSeries) ? (group.dailyMetricTimeSeries as Json[]) : []) {
      const metric = text(series.dailyMetric);
      const values = ((series.timeSeries ?? {}) as Json).datedValues;
      for (const dated of Array.isArray(values) ? (values as Json[]) : []) {
        const value = Number(text(dated.value) || 0);
        if (Number.isFinite(value) && value > 0) totals[metric] = (totals[metric] ?? 0) + value;
      }
    }
  }
  return totals;
}

/**
 * Reads the rating, reviews and activity from Google and keeps them, so the
 * page opens fast and still shows something if Google is slow later.
 */
export async function refreshProfile(db: Db, locationId: string, keys: AppKeys, fetcher: Fetcher, now: Date = new Date(), access?: string): Promise<void> {
  const row = await db.asSystem((client) =>
    client.query("select refresh_token, account_name, profile_name from google_profiles where location_id = $1", [locationId]),
  );
  const saved = row.rows[0];
  if (!saved) return;
  if (!saved.profile_name) {
    // Nothing picked yet: look again, in case Google has approved the site since.
    if (!access) await findProfiles(db, locationId, keys, fetcher);
    return;
  }
  try {
    const token = access ?? (await tokenCall(keys, { grant_type: "refresh_token", refresh_token: saved.refresh_token }, fetcher)).access;
    const listed = await read(fetcher, token, `${REVIEWS}/${saved.account_name}/${saved.profile_name}/reviews?pageSize=10&orderBy=${encodeURIComponent("updateTime desc")}`);
    const snapshot: Snapshot = {
      rating: typeof listed.averageRating === "number" && listed.averageRating > 0 ? Math.round(listed.averageRating * 10) / 10 : null,
      reviewCount: typeof listed.totalReviewCount === "number" ? listed.totalReviewCount : 0,
      reviews: (Array.isArray(listed.reviews) ? (listed.reviews as Json[]) : []).map(toReview).filter((review): review is Review => review !== null),
      activity: null,
    };
    let note: string | null = null;
    try {
      // Google's activity numbers run a few days behind, so the range ends yesterday.
      const to = new Date(now.getTime() - 24 * 60 * 60 * 1000);
      const from = new Date(to.getTime() - (ACTIVITY_DAYS - 1) * 24 * 60 * 60 * 1000);
      const totals = sumActivity(await read(fetcher, token, activityUrl(saved.profile_name, from, to)));
      snapshot.activity = {
        views: VIEW_METRICS.reduce((sum, metric) => sum + (totals[metric] ?? 0), 0),
        calls: totals.CALL_CLICKS ?? 0,
        website: totals.WEBSITE_CLICKS ?? 0,
        directions: totals.BUSINESS_DIRECTION_REQUESTS ?? 0,
        from: iso(from),
        to: iso(to),
      };
    } catch (error) {
      if (!(error instanceof ProfileError)) throw error;
      note = `Reviews are up to date, but the views and calls did not come through: ${error.message}`.slice(0, 400);
    }
    await db.asSystem((client) =>
      client.query("update google_profiles set snapshot = $2::jsonb, fetched_at = $3, last_error = $4 where location_id = $1", [
        locationId,
        JSON.stringify(snapshot),
        now,
        note,
      ]),
    );
  } catch (error) {
    await noteError(db, locationId, error);
  }
}

export type ProfileView = {
  title: string | null;
  choices: Choice[];
  snapshot: Snapshot | null;
  fetchedAt: Date | null;
  problem: string | null;
};

/** What the Reputation page shows. Null when no Google profile is connected. */
export async function getProfile(db: Db, locationId: string): Promise<ProfileView | null> {
  return db.asSystem(async (client) => {
    const row = await client.query("select title, choices, snapshot, fetched_at, last_error from google_profiles where location_id = $1", [locationId]);
    const saved = row.rows[0];
    return saved
      ? { title: saved.title, choices: saved.choices ?? [], snapshot: saved.snapshot, fetchedAt: saved.fetched_at, problem: saved.last_error }
      : null;
  });
}

const VIEW_STALE_MS = 15 * 60 * 1000;

/**
 * Called when someone opens Reputation: reads the profile again if what is
 * saved is more than 15 minutes old, so new reviews show up on their own.
 */
export async function refreshWhenViewed(db: Db, locationId: string, keys: AppKeys | null, fetcher: Fetcher, now: Date = new Date()): Promise<boolean> {
  if (!keys) return false;
  const due = await db.asSystem((client) =>
    client.query(
      `update google_profiles set date_updated = now()
        where location_id = $1 and profile_name is not null and coalesce(fetched_at, 'epoch') < $2 and date_updated < $2
        returning location_id`,
      [locationId, new Date(now.getTime() - VIEW_STALE_MS)],
    ),
  );
  // The touch above means two people opening the page at once start one read, not two.
  if (!due.rowCount) return false;
  await refreshProfile(db, locationId, keys, fetcher, now);
  return true;
}

/** The timer's pass: reads again the few profiles whose numbers have gone stale. */
export async function refreshStaleProfiles(db: Db, keys: AppKeys | null, fetcher: Fetcher, now: Date = new Date(), limit = 5): Promise<number> {
  if (!keys) return 0;
  const due = await db.asSystem((client) =>
    client.query(
      `select location_id from google_profiles where coalesce(fetched_at, date_updated) < $1
        order by coalesce(fetched_at, date_updated) limit $2`,
      [new Date(now.getTime() - STALE_MS), limit],
    ),
  );
  for (const row of due.rows) {
    await refreshProfile(db, row.location_id, keys, fetcher, now);
    // Touch the row even when nothing could be read, so one stuck profile does not hog every pass.
    await db.asSystem((client) => client.query("update google_profiles set date_updated = now() where location_id = $1", [row.location_id]));
  }
  return due.rows.length;
}
