import { createPrivateKey, sign } from "node:crypto";

/**
 * Google and Apple sign-in settings, read from the environment.
 *
 * Each provider turns on only when all of its settings are present, so the
 * site keeps working (with email and password alone) before they are entered.
 * Someone whose Google or Apple email matches an existing sign-in is signed in
 * as that person. Anyone else gets a new sign-in with their own practice
 * business (see givePracticeBusiness in accounts.ts), never anyone else's.
 *
 * Google
 * - GOOGLE_SIGNIN_CLIENT_ID, GOOGLE_SIGNIN_CLIENT_SECRET: the "Web application" OAuth client.
 * - GOOGLE_IOS_CLIENT_ID (optional): the "iOS" OAuth client, for the native
 *   Google sheet inside the iPhone app.
 *
 * Apple
 * - APPLE_SERVICES_ID: the Services ID (for example com.fineservicesllc.pipelinehq.web).
 * - APPLE_TEAM_ID, APPLE_KEY_ID: from the Apple Developer account.
 * - APPLE_PRIVATE_KEY: the whole .p8 "Sign in with Apple" key file.
 * - APPLE_APP_BUNDLE_ID (optional): the iPhone app's bundle ID, for the native
 *   Apple sheet inside the app. Defaults to the Pipeline HQ app.
 */

export const IPHONE_APP_BUNDLE_ID = "com.fineservicesllc.pipelinehq";

type Env = Record<string, string | undefined>;

const value = (env: Env, name: string) => env[name]?.trim() || undefined;

export type GoogleSettings = { webClientId: string; clientSecret: string; iosClientId?: string };
export type AppleSettings = {
  servicesId: string;
  teamId: string;
  keyId: string;
  privateKey: string;
  bundleId: string;
};

/**
 * Google offers the client as a downloadable JSON file, and pasting that whole
 * file into the secret box is an easy mistake. Pull the real values out of it.
 */
export function readGoogleClientFile(pasted: string): { clientId?: string; clientSecret?: string } | undefined {
  if (!pasted.startsWith("{")) return undefined;
  try {
    const file = JSON.parse(pasted) as Record<string, { client_id?: unknown; client_secret?: unknown }>;
    const client = file.web ?? file.installed;
    if (!client) return undefined;
    const pick = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
    return { clientId: pick(client.client_id), clientSecret: pick(client.client_secret) };
  } catch {
    return undefined;
  }
}

export function googleSettings(env: Env = process.env): GoogleSettings | undefined {
  let webClientId = value(env, "GOOGLE_SIGNIN_CLIENT_ID");
  let clientSecret = value(env, "GOOGLE_SIGNIN_CLIENT_SECRET");
  const file = clientSecret ? readGoogleClientFile(clientSecret) : undefined;
  if (file) {
    clientSecret = file.clientSecret;
    webClientId = file.clientId ?? webClientId;
  }
  if (!webClientId || !clientSecret) return undefined;
  return { webClientId, clientSecret, iosClientId: value(env, "GOOGLE_IOS_CLIENT_ID") };
}

export function appleSettings(env: Env = process.env): AppleSettings | undefined {
  const servicesId = value(env, "APPLE_SERVICES_ID");
  const teamId = value(env, "APPLE_TEAM_ID");
  const keyId = value(env, "APPLE_KEY_ID");
  const privateKey = value(env, "APPLE_PRIVATE_KEY");
  if (!servicesId || !teamId || !keyId || !privateKey) return undefined;
  return {
    servicesId,
    teamId,
    keyId,
    privateKey: normalizePrivateKey(privateKey),
    bundleId: value(env, "APPLE_APP_BUNDLE_ID") ?? IPHONE_APP_BUNDLE_ID,
  };
}

/**
 * Puts a pasted .p8 key back into PEM shape: hosting dashboards sometimes keep
 * line breaks as the two characters "\n", and people sometimes paste only the
 * middle of the file.
 */
export function normalizePrivateKey(pasted: string): string {
  // Single-line boxes (like Netlify's) squash the file's line breaks, so
  // rebuild the PEM from the base64 body whatever shape it arrived in.
  const body = pasted
    .replace(/\\n/g, "\n")
    .replace(/-----(BEGIN|END) PRIVATE KEY-----/g, "")
    .replace(/\s+/g, "");
  const lines = body.match(/.{1,64}/g) ?? [];
  return `-----BEGIN PRIVATE KEY-----\n${lines.join("\n")}\n-----END PRIVATE KEY-----\n`;
}

const base64url = (input: string | Buffer) => Buffer.from(input).toString("base64url");

/**
 * Apple wants its "client secret" as a short JWT signed with the .p8 key, and
 * refuses one older than six months. It is made fresh each time the server
 * starts, so nobody has to remember to renew it.
 */
export function appleClientSecret(settings: AppleSettings, now = new Date()): string {
  const issuedAt = Math.floor(now.getTime() / 1000);
  const header = { alg: "ES256", kid: settings.keyId, typ: "JWT" };
  const claims = {
    iss: settings.teamId,
    iat: issuedAt,
    exp: issuedAt + 60 * 60 * 24 * 150,
    aud: "https://appleid.apple.com",
    sub: settings.servicesId,
  };
  const unsigned = `${base64url(JSON.stringify(header))}.${base64url(JSON.stringify(claims))}`;
  const signature = sign("sha256", Buffer.from(unsigned), {
    key: createPrivateKey(settings.privateKey),
    dsaEncoding: "ieee-p1363",
  });
  return `${unsigned}.${base64url(signature)}`;
}

/** What the sign-in screen needs to know: which buttons to show. */
export type SocialSignInOptions = { google: boolean; apple: boolean; googleIosClientId?: string };

export function socialSignInOptions(env: Env = process.env): SocialSignInOptions {
  const google = googleSettings(env);
  return {
    google: Boolean(google),
    apple: Boolean(appleSettings(env)),
    googleIosClientId: google?.iosClientId,
  };
}

/** The Better Auth `socialProviders` block for whichever providers are set up. */
export function socialProviders(env: Env = process.env) {
  const google = googleSettings(env);
  const apple = appleSettings(env);
  return {
    ...(google && {
      google: {
        // The first is used for the website; the iOS one is also accepted so
        // ID tokens from the native Google sheet in the iPhone app verify.
        clientId: google.iosClientId ? [google.webClientId, google.iosClientId] : google.webClientId,
        clientSecret: google.clientSecret,
        prompt: "select_account" as const,
      },
    }),
    ...(apple && {
      apple: {
        clientId: apple.servicesId,
        clientSecret: appleClientSecret(apple),
        // Website tokens are issued to the Services ID; tokens from the native
        // Apple sheet in the iPhone app are issued to the app's bundle ID.
        audience: [apple.servicesId, apple.bundleId],
      },
    }),
  };
}
