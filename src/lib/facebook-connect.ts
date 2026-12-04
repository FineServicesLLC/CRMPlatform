import type { PoolClient } from "pg";
import { isId, type Actor } from "./contacts";
import type { Db } from "./db";
import { FacebookError, getConnection, GRAPH_VERSION, saveConnection, type Fetcher } from "./facebook-leads";

/**
 * "Connect with Facebook": the business signs in to Facebook once and picks
 * its Page, instead of copying a Page token by hand.
 *
 * The app's secret and the Page tokens never reach the browser. They are read
 * and written only by system code, after checking the person is an admin.
 */

const GRAPH = `https://graph.facebook.com/${GRAPH_VERSION}`;
const DIALOG = `https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`;

/** Holds the one-time value that ties a sign-in to the browser that began it. */
export const STATE_COOKIE = "fb_oauth_state";

/** The site's own address, without a trailing slash. */
export const siteBase = () => (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "");

/** Where Facebook sends the person back. Must be listed in the Meta app. */
export const redirectUri = () => `${siteBase()}/api/facebook/oauth/callback`;

/** What the connection needs: see the Page, subscribe it, and read its leads. */
export const SCOPES = [
  "pages_show_list",
  "pages_read_engagement",
  "pages_manage_metadata",
  "pages_manage_ads",
  "leads_retrieval",
  "ads_management",
  "business_management",
];

export type AppSettings = {
  appId: string;
  configId: string | null;
  /** Pages waiting for the person to choose one. Never includes tokens. */
  pendingPages: { id: string; name: string }[];
};

export type AppInput = { appId: string; appSecret: string; configId?: string };

type PendingPage = { id: string; name: string; token: string };
type StoredApp = { app_id: string; app_secret: string; config_id: string | null; pending_pages: PendingPage[] };

async function requireAdmin(client: PoolClient, actor: Actor): Promise<void> {
  const row = await client.query(
    "select 1 from location_users where location_id = $1 and user_id = $2 and role = 'admin'",
    [actor.locationId, actor.userId],
  );
  if (!row.rowCount) throw new FacebookError("Only an admin can change the Facebook connection.");
}

async function loadApp(db: Db, actor: Actor): Promise<StoredApp | null> {
  return db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    const row = await client.query(
      "select app_id, app_secret, config_id, pending_pages from facebook_apps where location_id = $1",
      [actor.locationId],
    );
    return (row.rows[0] as StoredApp | undefined) ?? null;
  });
}

/** The Meta app's settings without its secret, for the settings screen. */
export async function getApp(db: Db, actor: Actor): Promise<AppSettings | null> {
  const app = await loadApp(db, actor);
  if (!app) return null;
  return {
    appId: app.app_id,
    configId: app.config_id,
    pendingPages: app.pending_pages.map((page) => ({ id: page.id, name: page.name })),
  };
}

/** Saves the Meta app's id and secret. A blank secret keeps the saved one. */
export async function saveApp(db: Db, actor: Actor, input: AppInput): Promise<void> {
  const appId = input.appId.trim();
  const configId = (input.configId ?? "").trim() || null;
  if (!/^[0-9]{5,30}$/.test(appId)) throw new FacebookError("The App ID is the long number at the top of your Meta app.");
  if (configId && !/^[0-9]{5,30}$/.test(configId)) throw new FacebookError("The configuration ID is a long number.");
  const existing = await loadApp(db, actor);
  const secret = input.appSecret.trim() || (existing?.app_id === appId ? existing.app_secret : "");
  if (!/^[0-9a-f]{32}$/i.test(secret)) {
    throw new FacebookError("The app secret is 32 letters and numbers, from the Meta app's settings, Basic.");
  }
  await db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    await client.query(
      `insert into facebook_apps (location_id, app_id, app_secret, config_id) values ($1, $2, $3, $4)
       on conflict (location_id) do update set
         app_id = excluded.app_id, app_secret = excluded.app_secret, config_id = excluded.config_id, pending_pages = '[]'`,
      [actor.locationId, appId, secret, configId],
    );
  });
}

/** Where to send the person so Facebook can ask them to allow the connection. */
export function loginUrl(app: Pick<AppSettings, "appId" | "configId">, redirectUri: string, state: string): string {
  const params = new URLSearchParams({
    client_id: app.appId,
    redirect_uri: redirectUri,
    state,
    response_type: "code",
  });
  // An app on Facebook Login for Business asks through its saved
  // configuration; a plain app lists what it needs.
  if (app.configId) params.set("config_id", app.configId);
  else params.set("scope", SCOPES.join(","));
  return `${DIALOG}?${params}`;
}

const graphMessage = (body: unknown, status: number) => {
  const error = (body as { error?: { message?: unknown; code?: unknown } } | null)?.error;
  return `Facebook answered ${status}${error?.code ? ` (code ${String(error.code)})` : ""}: ${String(error?.message ?? "no details").slice(0, 300)}`;
};

async function tokenFrom(fetcher: Fetcher, params: Record<string, string>): Promise<string> {
  // Meta's token address takes the app secret as a parameter; it is sent in
  // the body of a POST so it stays out of address logs.
  const response = await fetcher(`${GRAPH}/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
  });
  const body = (await response.json().catch(() => null)) as { access_token?: unknown } | null;
  if (!response.ok || typeof body?.access_token !== "string" || !body.access_token) {
    throw new FacebookError(graphMessage(body, response.status));
  }
  return body.access_token;
}

async function listPages(fetcher: Fetcher, userToken: string): Promise<PendingPage[]> {
  const response = await fetcher(`${GRAPH}/me/accounts?fields=id,name,access_token&limit=100`, {
    headers: { Authorization: `Bearer ${userToken}` },
  });
  const body = (await response.json().catch(() => null)) as { data?: unknown } | null;
  if (!response.ok || !Array.isArray(body?.data)) throw new FacebookError(graphMessage(body, response.status));
  const pages: PendingPage[] = [];
  for (const row of body.data as Record<string, unknown>[]) {
    const id = typeof row?.id === "string" ? row.id : "";
    const token = typeof row?.access_token === "string" ? row.access_token : "";
    if (/^[0-9]{3,30}$/.test(id) && token) pages.push({ id, name: String(row.name ?? id).slice(0, 200), token });
  }
  return pages;
}

async function setPending(db: Db, actor: Actor, pages: PendingPage[]): Promise<void> {
  await db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    await client.query("update facebook_apps set pending_pages = $2::jsonb where location_id = $1", [
      actor.locationId,
      JSON.stringify(pages),
    ]);
  });
}

async function connectPage(db: Db, actor: Actor, app: StoredApp, page: PendingPage, fetcher: Fetcher): Promise<string> {
  // Keep where new leads go if a Page was connected before.
  const before = await getConnection(db, actor);
  await saveConnection(
    db,
    actor,
    {
      pageId: page.id,
      pageAccessToken: page.token,
      appSecret: app.app_secret,
      pipelineId: before?.pipelineId ?? null,
      stageId: before?.stageId ?? null,
    },
    fetcher,
  );
  await setPending(db, actor, []);
  return page.name;
}

export type LoginResult = { connected: string } | { choose: number };

/**
 * Finishes the sign-in: trades Facebook's one-time code for a lasting token,
 * finds the person's Pages and connects the Page. With several Pages, they
 * are kept (server side only) until the person picks one.
 */
export async function completeLogin(
  db: Db,
  actor: Actor,
  input: { code: string; redirectUri: string },
  fetcher: Fetcher,
): Promise<LoginResult> {
  const app = await loadApp(db, actor);
  if (!app) throw new FacebookError("Save your Meta app's ID and secret first.");
  if (!input.code) throw new FacebookError("Facebook did not send a sign-in code. Try again.");
  const identity = { client_id: app.app_id, client_secret: app.app_secret };
  const shortLived = await tokenFrom(fetcher, { ...identity, redirect_uri: input.redirectUri, code: input.code });
  // A Page token made from the long-lasting kind does not run out after an hour.
  const lasting = await tokenFrom(fetcher, { ...identity, grant_type: "fb_exchange_token", fb_exchange_token: shortLived });
  const pages = await listPages(fetcher, lasting);
  if (pages.length === 0) {
    throw new FacebookError("Facebook did not share any Page. Connect again and tick your Page when Facebook asks which ones.");
  }
  const before = await getConnection(db, actor);
  const only = pages.length === 1 ? pages[0] : pages.find((page) => page.id === before?.pageId);
  if (only) return { connected: await connectPage(db, actor, app, only, fetcher) };
  await setPending(db, actor, pages);
  return { choose: pages.length };
}

/** Connects the Page picked from the list Facebook shared. */
export async function choosePage(db: Db, actor: Actor, pageId: string, fetcher: Fetcher): Promise<string> {
  const app = await loadApp(db, actor);
  const page = app?.pending_pages.find((candidate) => candidate.id === pageId);
  if (!app || !page) throw new FacebookError("That Page is no longer waiting. Press Connect with Facebook again.");
  return connectPage(db, actor, app, page, fetcher);
}

/** Changes only where new leads are placed. */
export async function setLeadStage(db: Db, actor: Actor, pipelineId: string | null, stageId: string | null): Promise<void> {
  if (stageId && !(isId(stageId) && pipelineId && isId(pipelineId))) throw new FacebookError("That pipeline stage was not found.");
  await db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    if (stageId) {
      const stage = await client.query(
        "select 1 from pipeline_stages where id = $1 and location_id = $2 and pipeline_id = $3",
        [stageId, actor.locationId, pipelineId],
      );
      if (!stage.rowCount) throw new FacebookError("That pipeline stage was not found.");
    }
    const result = await client.query(
      "update facebook_connections set pipeline_id = $2, pipeline_stage_id = $3 where location_id = $1",
      [actor.locationId, stageId ? pipelineId : null, stageId],
    );
    if (!result.rowCount) throw new FacebookError("Connect your Facebook Page first.");
  });
}
