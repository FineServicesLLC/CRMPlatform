import { generateKeyPairSync, verify } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  appleClientSecret,
  appleSettings,
  googleSettings,
  normalizePrivateKey,
  socialSignInOptions,
} from "../src/lib/social-sign-in";
import { createTestDb, type TestDb } from "./helpers/db";

// next/headers only exists inside a running Next.js server.
vi.mock("next/headers", () => ({ headers: async () => new Headers(), cookies: async () => ({ set() {} }) }));

const appleKey = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const applePem = appleKey.privateKey.export({ type: "pkcs8", format: "pem" }).toString();

const env = {
  GOOGLE_SIGNIN_CLIENT_ID: "web-client.apps.googleusercontent.com",
  GOOGLE_SIGNIN_CLIENT_SECRET: "google-secret",
  GOOGLE_IOS_CLIENT_ID: "ios-client.apps.googleusercontent.com",
  APPLE_SERVICES_ID: "com.fineservicesllc.pipelinehq.web",
  APPLE_TEAM_ID: "TEAM123456",
  APPLE_KEY_ID: "KEY1234567",
  APPLE_PRIVATE_KEY: applePem,
};

describe("which buttons show", () => {
  it("shows nothing until a provider's settings are all there", () => {
    expect(socialSignInOptions({})).toEqual({ google: false, apple: false, googleIosClientId: undefined });
    expect(socialSignInOptions({ GOOGLE_SIGNIN_CLIENT_ID: "x" }).google).toBe(false);
    expect(socialSignInOptions({ ...env, APPLE_KEY_ID: " " }).apple).toBe(false);
    expect(socialSignInOptions(env)).toEqual({
      google: true,
      apple: true,
      googleIosClientId: env.GOOGLE_IOS_CLIENT_ID,
    });
  });
});

describe("Google client secret", () => {
  it("accepts Google's whole downloaded client file pasted as the secret", () => {
    const file = JSON.stringify({
      web: {
        client_id: "file-client.apps.googleusercontent.com",
        client_secret: "GOCSPX-from-file",
        redirect_uris: ["https://example.test/api/auth/callback/google"],
      },
    });
    const settings = googleSettings({ ...env, GOOGLE_SIGNIN_CLIENT_SECRET: file });
    expect(settings?.clientSecret).toBe("GOCSPX-from-file");
    expect(settings?.webClientId).toBe("file-client.apps.googleusercontent.com");
  });

  it("leaves a plain secret alone", () => {
    expect(googleSettings({ ...env, GOOGLE_SIGNIN_CLIENT_SECRET: " GOCSPX-plain " })?.clientSecret).toBe("GOCSPX-plain");
  });
});

describe("Apple key and client secret", () => {
  it("accepts the key pasted whole, squashed onto one line, with \\n escapes, or as only its middle", () => {
    const middle = applePem.split("\n").filter((l) => l && !l.startsWith("-----")).join("");
    const squashed = [applePem.replace(/\n/g, " "), applePem.replace(/\n/g, "")];
    for (const pasted of [applePem, applePem.replace(/\n/g, "\\n"), middle, ...squashed]) {
      expect(normalizePrivateKey(pasted)).toBe(applePem);
    }
  });

  it("signs an ES256 client secret Apple will accept", () => {
    const settings = appleSettings(env)!;
    const now = new Date("2026-12-10T00:00:00Z");
    const token = appleClientSecret(settings, now);
    const [header, claims, signature] = token.split(".");
    expect(JSON.parse(Buffer.from(header, "base64url").toString())).toEqual({
      alg: "ES256",
      kid: "KEY1234567",
      typ: "JWT",
    });
    const body = JSON.parse(Buffer.from(claims, "base64url").toString());
    expect(body).toMatchObject({ iss: "TEAM123456", sub: env.APPLE_SERVICES_ID, aud: "https://appleid.apple.com" });
    // Apple refuses a secret that lives longer than six months.
    expect(body.exp - body.iat).toBeLessThanOrEqual(180 * 24 * 60 * 60);
    const ok = verify(
      "sha256",
      Buffer.from(`${header}.${claims}`),
      { key: appleKey.publicKey, dsaEncoding: "ieee-p1363" },
      Buffer.from(signature, "base64url"),
    );
    expect(ok).toBe(true);
  });
});

describe("signing in with Google or Apple", () => {
  let db: TestDb;
  let accounts: typeof import("../src/lib/accounts");
  let authModule: typeof import("../src/lib/auth");
  let appDb: typeof import("../src/lib/db");
  let signingKey: CryptoKey;
  const saved = { ...process.env };

  const owner = {
    name: "Pat Owner",
    email: "pat@example.test",
    password: "correct horse battery",
    businessName: "Example Floors",
  };

  const idToken = async (claims: Record<string, unknown>, issuer: string, audience: string) =>
    new SignJWT({ email_verified: true, ...claims })
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuer(issuer)
      .setAudience(audience)
      .setSubject(String(claims.sub ?? "subject-1"))
      .setIssuedAt()
      .setExpirationTime("10m")
      .sign(signingKey);

  const googleToken = (claims: Record<string, unknown>, audience = env.GOOGLE_SIGNIN_CLIENT_ID) =>
    idToken(claims, "https://accounts.google.com", audience);
  const appleToken = (claims: Record<string, unknown>, audience = "com.fineservicesllc.pipelinehq") =>
    idToken(claims, "https://appleid.apple.com", audience);

  const signIn = async (provider: "google" | "apple", token: string, nonce?: string) => {
    const result = await authModule.auth().api.signInSocial({
      body: { provider, idToken: { token, nonce }, callbackURL: "/dashboard" },
    });
    if (!("user" in result)) throw new Error("expected a session, got a redirect");
    return result;
  };

  beforeAll(async () => {
    const keys = await generateKeyPair("RS256");
    signingKey = keys.privateKey;
    const jwk = { ...(await exportJWK(keys.publicKey)), kid: "test-key", alg: "RS256", use: "sig" };
    // Google's and Apple's public keys, served locally.
    const realFetch = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (url === "https://www.googleapis.com/oauth2/v3/certs" || url === "https://appleid.apple.com/auth/keys") {
        return new Response(JSON.stringify({ keys: [jwk] }), { headers: { "content-type": "application/json" } });
      }
      return realFetch(input, init);
    });

    db = await createTestDb();
    Object.assign(process.env, env, {
      DATABASE_URL: db.url,
      BETTER_AUTH_SECRET: "test-secret-test-secret-test-secret-1234",
      BETTER_AUTH_URL: "http://localhost:3000",
    });
    accounts = await import("../src/lib/accounts");
    authModule = await import("../src/lib/auth");
    appDb = await import("../src/lib/db");
    await accounts.createOwner(owner);
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await authModule.closeAuth();
    await appDb.db().end();
    await db.close();
    process.env = saved;
  });

  const peopleCount = async () =>
    (await db.admin.query("select count(*)::int as n from auth.users")).rows[0].n as number;

  it("signs in someone who already has an account, and links their Google login", async () => {
    const result = await signIn("google", await googleToken({ email: "Pat@Example.test", sub: "g-1", nonce: "n-1" }), "n-1");
    expect(result.user.email).toBe("pat@example.test");
    expect(result.token).toBeTruthy();
    const linked = await db.admin.query(`select "providerId", "accountId" from auth.accounts where "providerId" = 'google'`);
    expect(linked.rows).toEqual([{ providerId: "google", accountId: "g-1" }]);
  });

  it("accepts a token from the iPhone app's Google sheet (its own client ID)", async () => {
    const token = await googleToken({ email: "pat@example.test", sub: "g-1" }, env.GOOGLE_IOS_CLIENT_ID);
    expect((await signIn("google", token)).user.email).toBe("pat@example.test");
  });

  it("gives a stranger their own empty business, never the owner's", async () => {
    const before = await peopleCount();
    const google = await signIn("google", await googleToken({ email: "stranger@example.test", sub: "g-2" }));
    const apple = await signIn("apple", await appleToken({ email: "other-stranger@example.test", sub: "a-2" }));
    expect(await peopleCount()).toBe(before + 2);
    for (const result of [google, apple]) {
      expect(result.token).toBeTruthy();
      const rows = await db.admin.query(
        "select l.name, lu.role from location_users lu join locations l on l.id = lu.location_id where lu.user_id = $1",
        [result.user.id],
      );
      expect(rows.rows).toHaveLength(1);
      expect(rows.rows[0].role).toBe("admin");
      expect(rows.rows[0].name).not.toBe("Example Floors");
    }
  });

  it("refuses an address Google has not verified", async () => {
    const token = await googleToken({ email: "pat@example.test", sub: "g-3", email_verified: false });
    await expect(signIn("google", token)).rejects.toThrow(/account not linked/);
  });

  it("refuses a token meant for another app or with the wrong nonce", async () => {
    const other = await googleToken({ email: "pat@example.test", sub: "g-1" }, "someone-else.apps.googleusercontent.com");
    await expect(signIn("google", other)).rejects.toThrow(/invalid token/i);
    const nonced = await googleToken({ email: "pat@example.test", sub: "g-1", nonce: "right" });
    await expect(signIn("google", nonced, "wrong")).rejects.toThrow(/invalid token/i);
  });

  it("signs in with Apple from the iPhone app and from the website", async () => {
    const fromApp = await appleToken({ email: "pat@example.test", sub: "a-1", nonce: "n-2" });
    expect((await signIn("apple", fromApp, "n-2")).user.email).toBe("pat@example.test");
    const fromWeb = await appleToken({ email: "pat@example.test", sub: "a-1" }, env.APPLE_SERVICES_ID);
    expect((await signIn("apple", fromWeb)).user.email).toBe("pat@example.test");
  });

  it("sends website visitors to Google and Apple with this site as the return address", async () => {
    const google = await authModule.auth().api.signInSocial({
      body: { provider: "google", callbackURL: "/dashboard", disableRedirect: true },
    });
    const googleUrl = new URL(google.url!);
    expect(googleUrl.origin).toBe("https://accounts.google.com");
    expect(googleUrl.searchParams.get("client_id")).toBe(env.GOOGLE_SIGNIN_CLIENT_ID);
    expect(googleUrl.searchParams.get("redirect_uri")).toBe("http://localhost:3000/api/auth/callback/google");

    const apple = await authModule.auth().api.signInSocial({
      body: { provider: "apple", callbackURL: "/dashboard", disableRedirect: true },
    });
    const appleUrl = new URL(apple.url!);
    expect(appleUrl.origin).toBe("https://appleid.apple.com");
    expect(appleUrl.searchParams.get("client_id")).toBe(env.APPLE_SERVICES_ID);
    expect(appleUrl.searchParams.get("redirect_uri")).toBe("http://localhost:3000/api/auth/callback/apple");
  });
});
