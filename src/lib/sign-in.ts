import { parseSetCookieHeader, toCookieOptions } from "better-auth/cookies";
import { auth } from "./auth";

type CookieJar = { set: (name: string, value: string, options: ReturnType<typeof toCookieOptions>) => unknown };

export type SignInResult = { ok: true } | { ok: false; reason: "invalid" | "throttled" };

/**
 * Checks an email and password and, when they match, starts a session.
 *
 * It goes through the login library's own request handler rather than calling
 * it directly, because that is where repeated guesses from one address are
 * throttled. On success the session cookie is written to `jar` (the
 * request's cookies).
 */
export async function passwordSignIn(
  email: string,
  password: string,
  requestHeaders: Headers,
  jar: CookieJar,
): Promise<SignInResult> {
  const response = await authCall("/api/auth/sign-in/email", { email: email.trim().toLowerCase(), password }, requestHeaders);
  if (response.ok) {
    const setCookie = response.headers.get("set-cookie");
    if (!setCookie) throw new Error("Sign-in succeeded but no session was issued");
    parseSetCookieHeader(setCookie).forEach((cookie, name) => {
      if (name) jar.set(name, cookie.value, toCookieOptions(cookie));
    });
    return { ok: true };
  }
  return { ok: false, reason: response.status === 429 ? "throttled" : "invalid" };
}

/**
 * Calls one of the login library's own endpoints the way a browser would, so
 * its throttling of repeated attempts from one address applies.
 */
async function authCall(path: string, body: unknown, requestHeaders: Headers): Promise<Response> {
  const base = process.env.BETTER_AUTH_URL;
  if (!base) throw new Error("BETTER_AUTH_URL is not set");

  const headers = new Headers({ "content-type": "application/json", origin: new URL(base).origin });
  for (const name of ["x-forwarded-for", "user-agent"]) {
    const value = requestHeaders.get(name);
    if (value) headers.set(name, value);
  }
  return auth().handler(new Request(new URL(path, base), { method: "POST", headers, body: JSON.stringify(body) }));
}

export type ResetRequestResult = { ok: true } | { ok: false; reason: "throttled" };

/**
 * Emails a reset link when the address has a sign-in. The answer is the same
 * whether or not it does, so the form can't be used to find accounts.
 */
export async function requestPasswordReset(email: string, requestHeaders: Headers): Promise<ResetRequestResult> {
  const response = await authCall("/api/auth/request-password-reset", { email: email.trim().toLowerCase() }, requestHeaders);
  if (response.status === 429) return { ok: false, reason: "throttled" };
  return { ok: true };
}

export type ResetResult = { ok: true } | { ok: false; reason: "expired" | "throttled" | "rejected" };

/** Sets a new password with the one-time token from the emailed link. */
export async function resetPassword(token: string, newPassword: string, requestHeaders: Headers): Promise<ResetResult> {
  const response = await authCall("/api/auth/reset-password", { token, newPassword }, requestHeaders);
  if (response.ok) return { ok: true };
  if (response.status === 429) return { ok: false, reason: "throttled" };
  const body = (await response.json().catch(() => null)) as { code?: string } | null;
  return { ok: false, reason: body?.code === "INVALID_TOKEN" ? "expired" : "rejected" };
}
