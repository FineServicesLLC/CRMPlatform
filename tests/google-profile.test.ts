import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Actor } from "../src/lib/contacts";
import { createDb, type Db } from "../src/lib/db";
import * as profile from "../src/lib/google-profile";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

let test: TestDb;
let db: Db;
let s: Seed;
let owner: Actor;
let rep: Actor;
let outsider: Actor;

const keys = { id: "client-id", secret: ["client", "secret"].join("-") };
const NOW = new Date("2026-12-08T15:00:00Z");
const REDIRECT = "https://crm.example.test/api/google-profile/callback";

type Call = { url: URL; auth: string | null; body: Record<string, string> };
let calls: Call[] = [];
type Answer = { status?: number; body: unknown };
let google: {
  token: (call: Call) => Answer;
  accounts: () => Answer;
  locations: (account: string) => Answer;
  reviews: () => Answer;
  activity: () => Answer;
};

const fetcher: profile.Fetcher = async (address, init) => {
  const url = new URL(address);
  const call: Call = {
    url,
    auth: new Headers(init?.headers).get("Authorization"),
    body: Object.fromEntries(new URLSearchParams(typeof init?.body === "string" ? init.body : "")),
  };
  calls.push(call);
  let answer: Answer;
  if (url.host === "oauth2.googleapis.com") answer = google.token(call);
  else if (url.host === "mybusinessaccountmanagement.googleapis.com") answer = google.accounts();
  else if (url.host === "mybusinessbusinessinformation.googleapis.com") answer = google.locations(url.pathname.split("/").slice(2, 4).join("/"));
  else if (url.host === "mybusiness.googleapis.com") answer = google.reviews();
  else if (url.host === "businessprofileperformance.googleapis.com") answer = google.activity();
  else throw new Error(`unexpected call to ${url.host}`);
  return new Response(JSON.stringify(answer.body), { status: answer.status ?? 200 });
};

const review = (id: string, stars: string, more: Record<string, unknown> = {}) => ({
  reviewId: id,
  reviewer: { displayName: `Person ${id}` },
  starRating: stars,
  comment: `Comment ${id}`,
  createTime: "2026-12-01T10:00:00Z",
  updateTime: "2026-12-02T10:00:00Z",
  ...more,
});
const series = (metric: string, values: (string | undefined)[]) => ({
  dailyMetric: metric,
  timeSeries: { datedValues: values.map((value, index) => ({ date: { year: 2026, month: 11, day: index + 8 }, ...(value ? { value } : {}) })) },
});

beforeAll(async () => {
  test = await createTestDb();
  s = await seed(test);
  db = createDb(test.url);
  owner = { userId: s.owner, locationId: s.locationA };
  rep = { userId: s.rep, locationId: s.locationA };
  outsider = { userId: s.outsider, locationId: s.locationB };
});

beforeEach(() => {
  calls = [];
  google = {
    token: (call) => ({
      body: call.body.grant_type === "authorization_code"
        ? { access_token: "access-1", refresh_token: "refresh-1", scope: profile.PROFILE_SCOPE }
        : { access_token: "access-2" },
    }),
    accounts: () => ({ body: { accounts: [{ name: "accounts/111", accountName: "Mark", type: "PERSONAL" }] } }),
    locations: () => ({ body: { locations: [{ name: "locations/222", title: "Fine Services LLC" }] } }),
    reviews: () => ({
      body: {
        averageRating: 4.86,
        totalReviewCount: 57,
        reviews: [
          review("a", "FIVE", { reviewReply: { comment: "Thank you!", updateTime: "2026-12-03T10:00:00Z" } }),
          review("b", "FOUR", { reviewReplyUrl: "https://business.google.com/reviews/l/222/r/b" }),
          review("c", "ONE", { reviewer: { isAnonymous: true, displayName: "Hidden" }, comment: undefined, reviewReplyUrl: "https://evil.example/x" }),
          { reviewId: "d", starRating: "STAR_RATING_UNSPECIFIED" },
        ],
      },
    }),
    activity: () => ({
      body: {
        multiDailyMetricTimeSeries: [
          {
            dailyMetricTimeSeries: [
              series("BUSINESS_IMPRESSIONS_MOBILE_SEARCH", ["120", undefined, "80"]),
              series("BUSINESS_IMPRESSIONS_DESKTOP_MAPS", ["15"]),
              series("CALL_CLICKS", ["3", "4"]),
              series("BUSINESS_DIRECTION_REQUESTS", [undefined, "2"]),
            ],
          },
        ],
      },
    }),
  };
});

afterAll(async () => {
  await db.end();
  await test.close();
});

const connect = (actor: Actor) => profile.completeProfileSignIn(db, actor, { code: "one-time", redirectUri: REDIRECT, keys }, fetcher, NOW);

describe("the Google sign-in", () => {
  it("asks only to see the Business Profile, for lasting access", () => {
    const url = new URL(profile.profileSignInUrl(keys, REDIRECT, "state-1"));
    expect(url.origin + url.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: "client-id",
      redirect_uri: REDIRECT,
      scope: "https://www.googleapis.com/auth/business.manage",
      access_type: "offline",
      state: "state-1",
    });
    expect(url.search).not.toContain(keys.secret);
  });

  it("is for admins only", async () => {
    await expect(connect(rep)).rejects.toThrow(/Only an admin/);
    expect(calls).toHaveLength(0);
  });

  it("needs lasting access and the profile permission", async () => {
    google.token = () => ({ body: { access_token: "a" } });
    await expect(connect(owner)).rejects.toThrow(/lasting access/);
    google.token = () => ({ body: { access_token: "a", refresh_token: "r", scope: "openid email" } });
    await expect(connect(owner)).rejects.toThrow(/was not allowed/);
    expect(await profile.getProfile(db, s.locationA)).toBeNull();
  });
});

describe("a connected profile", () => {
  it("picks the only profile and reads rating, reviews and 30 days of activity", async () => {
    await connect(owner);
    const shown = await profile.getProfile(db, s.locationA);
    expect(shown?.title).toBe("Fine Services LLC");
    expect(shown?.problem).toBeNull();
    expect(shown?.fetchedAt?.toISOString()).toBe(NOW.toISOString());
    expect(shown?.snapshot).toMatchObject({ rating: 4.9, reviewCount: 57 });
    expect(shown?.snapshot?.reviews).toEqual([
      { id: "a", name: "Person a", stars: 5, comment: "Comment a", at: "2026-12-02T10:00:00Z", reply: "Thank you!", replyUrl: null },
      { id: "b", name: "Person b", stars: 4, comment: "Comment b", at: "2026-12-02T10:00:00Z", reply: null, replyUrl: "https://business.google.com/reviews/l/222/r/b" },
      // Anonymous reviewers stay anonymous, and a reply link that is not Google's is dropped.
      { id: "c", name: "A Google user", stars: 1, comment: "", at: "2026-12-02T10:00:00Z", reply: null, replyUrl: null },
    ]);
    // Days Google leaves out count as zero; the four kinds of views are added together.
    expect(shown?.snapshot?.activity).toEqual({ views: 215, calls: 7, website: 0, directions: 2, from: "2026-11-08", to: "2026-12-07" });
  });

  it("asks Google the way its reference says", async () => {
    await connect(owner);
    const byHost = (host: string) => calls.find((call) => call.url.host === host)!;
    expect(calls[0].body).toMatchObject({ grant_type: "authorization_code", code: "one-time", redirect_uri: REDIRECT, client_id: "client-id" });
    expect(byHost("mybusinessbusinessinformation.googleapis.com").url.pathname).toBe("/v1/accounts/111/locations");
    expect(byHost("mybusinessbusinessinformation.googleapis.com").url.searchParams.get("readMask")).toBe("name,title");
    const reviews = byHost("mybusiness.googleapis.com");
    expect(reviews.url.pathname).toBe("/v4/accounts/111/locations/222/reviews");
    expect(reviews.url.searchParams.get("orderBy")).toBe("updateTime desc");
    expect(reviews.auth).toBe("Bearer access-1");
    const activity = byHost("businessprofileperformance.googleapis.com");
    expect(activity.url.pathname).toBe("/v1/locations/222:fetchMultiDailyMetricsTimeSeries");
    expect(activity.url.searchParams.getAll("dailyMetrics")).toEqual(expect.arrayContaining(["CALL_CLICKS", "WEBSITE_CLICKS", "BUSINESS_DIRECTION_REQUESTS", "BUSINESS_IMPRESSIONS_MOBILE_MAPS"]));
    expect(Object.fromEntries(activity.url.searchParams)).toMatchObject({
      "dailyRange.start_date.year": "2026", "dailyRange.start_date.month": "11", "dailyRange.start_date.day": "8",
      "dailyRange.end_date.year": "2026", "dailyRange.end_date.month": "12", "dailyRange.end_date.day": "7",
    });
  });

  it("keeps the reviews when only the activity numbers fail", async () => {
    google.activity = () => ({ status: 500, body: { error: { message: "backend error" } } });
    await connect(owner);
    const shown = await profile.getProfile(db, s.locationA);
    expect(shown?.snapshot?.reviewCount).toBe(57);
    expect(shown?.snapshot?.activity).toBeNull();
    expect(shown?.problem).toMatch(/Reviews are up to date/);
  });

  it("keeps the last good numbers when a later read fails, and says why", async () => {
    await connect(owner);
    google.reviews = () => ({ status: 401, body: { error: { message: "Invalid Credentials" } } });
    await profile.refreshProfile(db, s.locationA, keys, fetcher, new Date(NOW.getTime() + 1000));
    const shown = await profile.getProfile(db, s.locationA);
    expect(shown?.snapshot?.reviewCount).toBe(57);
    expect(shown?.problem).toMatch(/connection has ended/);
    expect(calls.some((call) => call.body.grant_type === "refresh_token" && call.body.refresh_token === "refresh-1")).toBe(true);
  });

  it("lets the owner choose when they manage several profiles", async () => {
    google.locations = () => ({ body: { locations: [{ name: "locations/222", title: "Fine Services LLC" }, { name: "locations/333", title: "Fine Services North" }] } });
    await connect(owner);
    let shown = await profile.getProfile(db, s.locationA);
    expect(shown?.title).toBeNull();
    expect(shown?.choices.map((choice) => choice.title)).toEqual(["Fine Services LLC", "Fine Services North"]);
    expect(calls.some((call) => call.url.host === "mybusiness.googleapis.com")).toBe(false);
    await expect(profile.chooseProfile(db, rep, "locations/333")).rejects.toThrow(/Only an admin/);
    await expect(profile.chooseProfile(db, owner, "locations/999")).rejects.toThrow(/not in the list/);
    await profile.chooseProfile(db, owner, "locations/333");
    await profile.refreshProfile(db, s.locationA, keys, fetcher, NOW);
    shown = await profile.getProfile(db, s.locationA);
    expect(shown?.title).toBe("Fine Services North");
    expect(calls.at(-2)?.url.pathname).toBe("/v4/accounts/111/locations/333/reviews");
  });

  it("explains the wait while Google has not approved the site, then picks up by itself", async () => {
    google.accounts = () => ({ status: 429, body: { error: { message: "Quota exceeded for quota metric 'Requests' and limit 'Requests per minute'" } } });
    await connect(owner);
    let shown = await profile.getProfile(db, s.locationA);
    expect(shown?.title).toBeNull();
    expect(shown?.problem).toMatch(/has not switched on Business Profile data/);
    // Approved later: the timer's pass finds the profile, the next one reads it.
    google.accounts = () => ({ body: { accounts: [{ name: "accounts/111" }] } });
    const later = new Date(Date.now() + profile.STALE_MS + 60_000);
    expect(await profile.refreshStaleProfiles(db, keys, fetcher, later)).toBe(1);
    shown = await profile.getProfile(db, s.locationA);
    expect(shown?.title).toBe("Fine Services LLC");
    expect(shown?.problem).toBeNull();
    expect(await profile.refreshStaleProfiles(db, keys, fetcher, new Date(Date.now() + 2 * profile.STALE_MS))).toBe(1);
    expect((await profile.getProfile(db, s.locationA))?.snapshot?.reviewCount).toBe(57);
    expect(await profile.refreshStaleProfiles(db, null, fetcher, later)).toBe(0);
  });

  it("reads Google again when the page is opened and the numbers are over 15 minutes old", async () => {
    await connect(owner);
    const base = Math.max(Date.now(), NOW.getTime());
    const soon = new Date(base + 5 * 60_000);
    const later = new Date(base + 20 * 60_000);
    calls.length = 0;
    expect(await profile.refreshWhenViewed(db, s.locationA, keys, fetcher, soon)).toBe(false);
    expect(await profile.refreshWhenViewed(db, s.locationA, null, fetcher, later)).toBe(false);
    expect(calls).toHaveLength(0);
    expect(await profile.refreshWhenViewed(db, s.locationA, keys, fetcher, later)).toBe(true);
    expect(calls.some((call) => call.url.pathname.endsWith("/reviews"))).toBe(true);
    expect(await profile.refreshWhenViewed(db, s.locationB, keys, fetcher, later)).toBe(false);
  });

  it("says so when the Google account has no profile", async () => {
    google.locations = () => ({ body: {} });
    await connect(owner);
    expect((await profile.getProfile(db, s.locationA))?.problem).toMatch(/does not own or manage/);
  });

  it("is one business's own, hidden from signed-in users, and can be disconnected", async () => {
    await connect(owner);
    expect(await profile.getProfile(db, s.locationB)).toBeNull();
    await expect(db.withUser(owner.userId, (client) => client.query("select * from google_profiles"))).rejects.toThrow(/permission denied/);
    await expect(profile.disconnectProfile(db, rep)).rejects.toThrow(/Only an admin/);
    await profile.disconnectProfile(db, outsider);
    expect(await profile.getProfile(db, s.locationA)).not.toBeNull();
    await profile.disconnectProfile(db, owner);
    expect(await profile.getProfile(db, s.locationA)).toBeNull();
  });
});
