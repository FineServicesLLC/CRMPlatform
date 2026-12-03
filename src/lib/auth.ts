import { betterAuth } from "better-auth";
import { nextCookies } from "better-auth/next-js";
import { Pool } from "pg";

/**
 * Sign-in, built on the Better Auth library. Its tables live in the auth
 * schema (see db/migrations/*_login.sql).
 *
 * Public sign-up is off: the first account is created once on the setup
 * screen, and after that only an admin can add people.
 */
function build() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");

  pool = new Pool({ connectionString, options: "-c search_path=auth" });
  return betterAuth({
    database: pool,
    user: { modelName: "users" },
    session: { modelName: "sessions" },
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
