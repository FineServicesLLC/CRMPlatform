import { auth, MIN_PASSWORD_LENGTH } from "./auth";
import { db } from "./db";

export type NewOwner = {
  name: string;
  email: string;
  password: string;
  businessName: string;
  timezone?: string;
};

export class SetupError extends Error {}

/** True until the first account exists. The setup screen is open only then. */
export async function needsSetup(): Promise<boolean> {
  return db().asSystem(async (client) => {
    const result = await client.query("select not exists (select 1 from auth.users) as empty");
    return result.rows[0].empty as boolean;
  });
}

/**
 * Creates the first person, their business and their admin membership.
 * Works exactly once: as soon as any account exists it refuses.
 */
export async function createOwner(input: NewOwner): Promise<{ userId: string; locationId: string }> {
  const name = input.name.trim();
  const email = input.email.trim().toLowerCase();
  const businessName = input.businessName.trim();
  if (!name) throw new SetupError("Enter your name.");
  if (!businessName) throw new SetupError("Enter your business name.");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new SetupError("Enter a valid email.");
  if (input.password.length < MIN_PASSWORD_LENGTH) {
    throw new SetupError(`Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`);
  }

  const context = await auth().$context;
  const passwordHash = await context.password.hash(input.password);

  return db().asSystem(async (client) => {
    // One setup at a time, so two people cannot both become "the first".
    await client.query("select pg_advisory_xact_lock(hashtext('platform-setup'))");
    const taken = await client.query("select 1 from auth.users limit 1");
    if (taken.rowCount) throw new SetupError("Setup has already been completed.");

    const user = await client.query(
      `insert into auth.users (name, email, "emailVerified") values ($1, $2, true) returning id`,
      [name, email],
    );
    const userId = user.rows[0].id as string;
    await client.query(
      `insert into auth.accounts ("accountId", "providerId", "userId", password, "updatedAt")
       values ($1::text, 'credential', $1::uuid, $2, now())`,
      [userId, passwordHash],
    );
    const location = await client.query(
      "insert into public.locations (name, email, timezone) values ($1, $2, $3) returning id",
      [businessName, email, input.timezone ?? "America/Chicago"],
    );
    const locationId = location.rows[0].id as string;
    await client.query(
      "insert into public.location_users (location_id, user_id, role) values ($1, $2, 'admin')",
      [locationId, userId],
    );
    return { userId, locationId };
  });
}
