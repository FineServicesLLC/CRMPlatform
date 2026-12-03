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
  const base = process.env.BETTER_AUTH_URL;
  if (!base) throw new Error("BETTER_AUTH_URL is not set");

  const headers = new Headers({ "content-type": "application/json", origin: new URL(base).origin });
  for (const name of ["x-forwarded-for", "user-agent"]) {
    const value = requestHeaders.get(name);
    if (value) headers.set(name, value);
  }

  const response = await auth().handler(
    new Request(new URL("/api/auth/sign-in/email", base), {
      method: "POST",
      headers,
      body: JSON.stringify({ email: email.trim().toLowerCase(), password }),
    }),
  );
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
