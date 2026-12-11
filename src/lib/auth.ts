import { betterAuth } from "better-auth";
import { nextCookies } from "better-auth/next-js";
import { createHmac } from "node:crypto";
import { Pool } from "pg";

/**
 * Sign-in, built on the Better Auth library. Its tables live in the auth
 * schema (see db/migrations/*_login.sql).
 *
 * Public sign-up is off: the first account is created once on the setup
 * screen, and after that only an admin can add people.
 */
/**
 * The value that signs session cookies. Set BETTER_AUTH_SECRET to choose it.
 * Without one it is derived from the database address, which already holds a
 * long random password that only the host knows, so nobody has to invent and
 * store a second secret. Changing the database password signs everyone out.
 */
export function signingSecret(connectionString: string): string {
  const chosen = process.env.BETTER_AUTH_SECRET;
  if (chosen) return chosen;
  return createHmac("sha256", connectionString)
    .update("crm-platform session signing v1")
    .digest("hex");
}

function build() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");

  pool = new Pool({ connectionString, options: "-c search_path=auth" });
  return betterAuth({
    secret: signingSecret(connectionString),
    database: pool,
    user: { modelName: "users" },
    session: {
      modelName: "sessions",
      // A login lasts 60 days and is pushed forward each day it is used, so
      // the owner's browser (and the daily ads check that reads it) stays
      // signed in. Better Auth's default of 7 days signed people out too often.
      expiresIn: SESSION_DAYS * 24 * 60 * 60,
      updateAge: 24 * 60 * 60,
    },
    account: { modelName: "accounts" },
    verification: { modelName: "verifications" },
    advanced: { database: { generateId: "uuid" } },
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
    },
    // Throttles repeated sign-in attempts from one address, in every
    // environment, counted in the database so it holds across app copies.
    rateLimit: { enabled: true, storage: "database" },
    // Must stay last: lets server actions set the session cookie.
    plugins: [nextCookies()],
  });
}

export const MIN_PASSWORD_LENGTH = 12;

/** How long a login lasts without being used. */
export const SESSION_DAYS = 60;

type Auth = ReturnType<typeof build>;
let shared: Auth | undefined;
let pool: Pool | undefined;

/** Built on first use so a build without secrets does not fail. */
export function auth(): Auth {
  shared ??= build();
  return shared;
}

/** Closes the sign-in database connections (used by tests and scripts). */
export async function closeAuth(): Promise<void> {
  await pool?.end();
  pool = undefined;
  shared = undefined;
}
