import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDb, type Db } from "../src/lib/db";
import { choosePage, completeLogin, getApp, loginUrl, platformApp, saveApp, SCOPES, setLeadStage } from "../src/lib/facebook-connect";
import { FacebookError, getConnection, GRAPH_VERSION, secretsForPages, type Fetcher } from "../src/lib/facebook-leads";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

// Made up: the right shape for an app secret, and nothing more.
const SECRET = "cd".repeat(16);
const APP = "1234567890";
const REDIRECT = "https://crm.test/api/facebook/oauth/callback";

let testDb: TestDb;
let db: Db;
let ids: Seed;
let owner: { userId: string; locationId: string };
let rep: { userId: string; locationId: string };

type Call = { url: string; method: string; auth?: string; body: Record<string, string> };

/** A stand-in for Meta's sign-in and Pages answers. Records every call. */
function meta(pages: { id: string; name: string }[], options: { badCode?: boolean } = {}) {
  const calls: Call[] = [];
  const fetcher: Fetcher = async (url, init) => {
    const body = Object.fromEntries(new URLSearchParams(init.body ?? ""));
    calls.push({ url, method: init.method ?? "GET", auth: init.headers.Authorization, body });
    const path = new URL(url).pathname.split("/").slice(2).join("/");
    const answer = (status: number, json: unknown) => ({ ok: status < 400, status, json: async () => json });
    if (path === "oauth/access_token") {
      if (body.client_id !== APP || body.client_secret !== SECRET) return answer(400, { error: { code: 101, message: "Wrong app" } });
      if (body.grant_type === "fb_exchange_token") {
        return body.fb_exchange_token === "short-user-token" ? answer(200, { access_token: "long-user-token" }) : answer(400, { error: { code: 190, message: "Bad token" } });
      }
      if (options.badCode || body.code !== "good-code" || body.redirect_uri !== REDIRECT) {
        return answer(400, { error: { code: 100, message: "This authorization code has expired." } });
      }
      return answer(200, { access_token: "short-user-token" });
    }
    if (path === "me/accounts") {
      if (init.headers.Authorization !== "Bearer long-user-token") return answer(400, { error: { code: 190, message: "Bad token" } });
      return answer(200, { data: pages.map((page) => ({ ...page, access_token: `page-token-${page.id}` })) });
    }
    const page = pages.find((candidate) => path === candidate.id || path === `${candidate.id}/subscribed_apps`);
    if (!page || init.headers.Authorization !== `Bearer page-token-${page.id}`) return answer(400, { error: { code: 190, message: "Bad token" } });
    return path.endsWith("subscribed_apps") ? answer(200, { success: true }) : answer(200, { id: page.id, name: page.name });
  };
  return { fetcher, calls };
}

const FLOORS = { id: "100200300400", name: "Test Floors" };
const OTHER = { id: "500600700800", name: "Other Page" };

beforeAll(async () => {
  testDb = await createTestDb();
  ids = await seed(testDb);
  db = createDb(testDb.url);
  owner = { userId: ids.owner, locationId: ids.locationA };
  rep = { userId: ids.rep, locationId: ids.locationA };
});

afterAll(async () => {
  await db.end();
  await testDb.close();
});

describe("the Meta app's settings", () => {
  it("are saved by an admin only, and checked for shape", async () => {
    await expect(saveApp(db, rep, { appId: APP, appSecret: SECRET })).rejects.toThrow(/Only an admin/);
    await expect(saveApp(db, owner, { appId: "abc", appSecret: SECRET })).rejects.toThrow(/App ID/);
    await expect(saveApp(db, owner, { appId: APP, appSecret: "short" })).rejects.toThrow(/app secret/);
    await expect(saveApp(db, owner, { appId: APP, appSecret: "" })).rejects.toThrow(/app secret/);
    await saveApp(db, owner, { appId: APP, appSecret: SECRET });
    expect(await getApp(db, owner)).toEqual({ appId: APP, configId: null, pendingPages: [], platform: false });
  });

  it("keep the saved secret when the form leaves it blank, but not for a different app", async () => {
    await saveApp(db, owner, { appId: APP, appSecret: "", configId: "777888999" });
    expect((await getApp(db, owner))?.configId).toBe("777888999");
    await expect(saveApp(db, owner, { appId: "99999999", appSecret: "" })).rejects.toThrow(/app secret/);
    await saveApp(db, owner, { appId: APP, appSecret: "" });
  });

  it("never reach a signed-in person's own queries, a visitor, or the screen", async () => {
    await expect(testDb.as(ids.owner, (client) => client.query("select * from facebook_apps"))).rejects.toThrow(/permission denied/);
    await expect(testDb.as(null, (client) => client.query("select * from facebook_apps"))).rejects.toThrow(/permission denied/);
    expect(JSON.stringify(await getApp(db, owner))).not.toContain(SECRET);
    await expect(getApp(db, rep)).rejects.toThrow(/Only an admin/);
  });
});

describe("the address Facebook is asked at", () => {
  it("names the app, the way back and the one-time value, and lists what is needed", () => {
    const url = new URL(loginUrl({ appId: APP, configId: null }, REDIRECT, "state-123"));
    expect(url.origin + url.pathname).toBe(`https://www.facebook.com/${GRAPH_VERSION}/dialog/oauth`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: APP, redirect_uri: REDIRECT, state: "state-123", response_type: "code", scope: SCOPES.join(","),
    });
    expect(SCOPES).toEqual(expect.arrayContaining(["leads_retrieval", "pages_manage_metadata", "pages_show_list"]));
  });

  it("uses the app's saved configuration instead when it has one", () => {
    const url = new URL(loginUrl({ appId: APP, configId: "777888999" }, REDIRECT, "s"));
    expect(url.searchParams.get("config_id")).toBe("777888999");
    expect(url.searchParams.has("scope")).toBe(false);
    expect(url.search).not.toContain(SECRET);
  });
});

describe("finishing the sign-in", () => {
  it("connects the Page when there is exactly one, with a lasting token, and subscribes it", async () => {
    const { fetcher, calls } = meta([FLOORS]);
    expect(await completeLogin(db, owner, { code: "good-code", redirectUri: REDIRECT }, fetcher)).toEqual({ connected: "Test Floors" });
    expect(await getConnection(db, owner)).toMatchObject({ pageId: FLOORS.id, pageName: "Test Floors", enabled: true });
    // The webhook can now check signatures for this Page with the app's secret.
    expect(await secretsForPages(db, [FLOORS.id])).toEqual([SECRET]);
    const stored = await testDb.admin.query("select page_access_token from facebook_connections where location_id = $1", [ids.locationA]);
    expect(stored.rows[0].page_access_token).toBe(`page-token-${FLOORS.id}`);
    expect(calls.map((call) => `${call.method} ${new URL(call.url).pathname.split("/").slice(2).join("/")}`)).toEqual([
      "POST oauth/access_token", "POST oauth/access_token", "GET me/accounts", `GET ${FLOORS.id}`, `POST ${FLOORS.id}/subscribed_apps`,
    ]);
    // Secrets travel in the body or a header, never in an address.
    for (const call of calls) {
      expect(call.url).not.toContain(SECRET);
      expect(call.url).not.toContain("token-");
      expect(call.url).not.toContain("good-code");
    }
  });

  it("keeps where new leads go when connecting again", async () => {
    await setLeadStage(db, owner, ids.pipeline, ids.stageNew);
    await completeLogin(db, owner, { code: "good-code", redirectUri: REDIRECT }, meta([FLOORS]).fetcher);
    expect(await getConnection(db, owner)).toMatchObject({ pipelineId: ids.pipeline, stageId: ids.stageNew });
    await setLeadStage(db, owner, null, null);
    expect(await getConnection(db, owner)).toMatchObject({ pipelineId: null, stageId: null });
    await expect(setLeadStage(db, owner, ids.pipeline, "nope")).rejects.toThrow(/not found/);
    await expect(setLeadStage(db, rep, null, null)).rejects.toThrow(/Only an admin/);
  });

  it("with several Pages, reconnects the one already connected", async () => {
    expect(await completeLogin(db, owner, { code: "good-code", redirectUri: REDIRECT }, meta([OTHER, FLOORS]).fetcher)).toEqual({ connected: "Test Floors" });
  });

  it("with several Pages and none connected, waits for a choice without showing tokens", async () => {
    await testDb.admin.query("delete from facebook_connections where location_id = $1", [ids.locationA]);
    const { fetcher } = meta([OTHER, FLOORS]);
    expect(await completeLogin(db, owner, { code: "good-code", redirectUri: REDIRECT }, fetcher)).toEqual({ choose: 2 });
    expect(await getConnection(db, owner)).toBeNull();
    const app = await getApp(db, owner);
    expect(app?.pendingPages).toEqual([OTHER, FLOORS]);
    expect(JSON.stringify(app)).not.toContain("page-token");

    await expect(choosePage(db, owner, "999", fetcher)).rejects.toThrow(/no longer waiting/);
    await expect(choosePage(db, rep, FLOORS.id, fetcher)).rejects.toThrow(/Only an admin/);
    expect(await choosePage(db, owner, FLOORS.id, fetcher)).toBe("Test Floors");
    expect((await getConnection(db, owner))?.pageId).toBe(FLOORS.id);
    // The other Page's token is not kept once the choice is made.
    expect((await getApp(db, owner))?.pendingPages).toEqual([]);
    const left = await testDb.admin.query("select pending_pages from facebook_apps where location_id = $1", [ids.locationA]);
    expect(left.rows[0].pending_pages).toEqual([]);
  });

  it("explains itself when Facebook refuses the code or shares no Page", async () => {
    await expect(completeLogin(db, owner, { code: "good-code", redirectUri: REDIRECT }, meta([FLOORS], { badCode: true }).fetcher)).rejects.toThrow(/authorization code has expired/);
    await expect(completeLogin(db, owner, { code: "", redirectUri: REDIRECT }, meta([FLOORS]).fetcher)).rejects.toThrow(/sign-in code/);
    await expect(completeLogin(db, owner, { code: "good-code", redirectUri: REDIRECT }, meta([]).fetcher)).rejects.toThrow(/did not share any Page/);
    await expect(completeLogin(db, rep, { code: "good-code", redirectUri: REDIRECT }, meta([FLOORS]).fetcher)).rejects.toThrow(FacebookError);
  });

  it("refuses before the app's settings are saved", async () => {
    const other = { userId: ids.outsider, locationId: ids.locationB };
    await expect(completeLogin(db, other, { code: "good-code", redirectUri: REDIRECT }, meta([FLOORS]).fetcher)).rejects.toThrow(/Save your Meta app/);
  });
});

describe("the site's own Facebook app", () => {
  const SITE = { FACEBOOK_APP_ID: APP, FACEBOOK_APP_SECRET: SECRET };
  let other: { userId: string; locationId: string };

  it("is read from the host's settings, and only when it has the right shape", () => {
    expect(platformApp({})).toBeNull();
    expect(platformApp({ FACEBOOK_APP_ID: APP })).toBeNull();
    expect(platformApp({ FACEBOOK_APP_ID: APP, FACEBOOK_APP_SECRET: "short" })).toBeNull();
    expect(platformApp({ ...SITE, FACEBOOK_CONFIG_ID: "777888999" })).toEqual({ appId: APP, appSecret: SECRET, configId: "777888999" });
  });

  it("lets a business that never entered an app connect with one press", async () => {
    other = { userId: ids.outsider, locationId: ids.locationB };
    expect(await getApp(db, other, SITE)).toEqual({ appId: APP, configId: null, pendingPages: [], platform: true });
    const { fetcher } = meta([OTHER]);
    expect(await completeLogin(db, other, { code: "good-code", redirectUri: REDIRECT }, fetcher, SITE)).toEqual({ connected: "Other Page" });
    expect(await getConnection(db, other)).toMatchObject({ pageId: OTHER.id, enabled: true });
    expect(await secretsForPages(db, [OTHER.id])).toEqual([SECRET]);
    // The row made for that business holds no secret of its own.
    const row = await testDb.admin.query("select app_secret, pending_pages from facebook_apps where location_id = $1", [ids.locationB]);
    expect(row.rows).toEqual([{ app_secret: "", pending_pages: [] }]);
    // Without the site's app, that empty row does not count as a saved app.
    expect(await getApp(db, other, {})).toBeNull();
  });

  it("keeps Pages waiting for a choice, then connects the one picked", async () => {
    await testDb.admin.query("delete from facebook_connections where location_id = $1", [ids.locationB]);
    const { fetcher } = meta([OTHER, { id: "111222333444", name: "Second Page" }]);
    expect(await completeLogin(db, other, { code: "good-code", redirectUri: REDIRECT }, fetcher, SITE)).toEqual({ choose: 2 });
    expect((await getApp(db, other, SITE))?.pendingPages.map((page) => page.name)).toEqual(["Other Page", "Second Page"]);
    expect(await choosePage(db, other, "111222333444", fetcher, SITE)).toBe("Second Page");
  });

  it("does not let a business replace it, and still needs an admin", async () => {
    await expect(saveApp(db, owner, { appId: "99999999", appSecret: "ef".repeat(16) }, SITE)).rejects.toThrow(/already set up/);
    await expect(getApp(db, rep, SITE)).rejects.toThrow(/Only an admin/);
  });
});

describe("replacing a business's own app secret", () => {
  it("carries the new secret to the connected Page, so its leads keep being believed", async () => {
    const fresh = "ef".repeat(16);
    await saveApp(db, owner, { appId: APP, appSecret: fresh });
    expect(await secretsForPages(db, [FLOORS.id])).toEqual([fresh]);
  });
});
