import { auth, MIN_PASSWORD_LENGTH } from "./auth";
import type { PoolClient } from "pg";
import { db } from "./db";
import { addStarterPipeline } from "./opportunities";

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
    await addStarterPipeline(client, locationId);
    return { userId, locationId };
  });
}

/** True when this person is an admin of the very first business: the site owner. */
export async function isSiteOwner(userId: string): Promise<boolean> {
  return db().asSystem(async (client) => {
    const result = await client.query(
      `select exists (
         select 1 from public.location_users lu
          where lu.user_id = $1 and lu.role = 'admin'
            and lu.location_id = (select id from public.locations order by date_added, id limit 1)
       ) as owner`,
      [userId],
    );
    return result.rows[0].owner as boolean;
  });
}

const DEMO_STAGES = ["New lead", "Estimate sent", "Job scheduled", "Job done"];

/** Made-up people only. The 555-01xx phone range is reserved for fiction. */
const DEMO_PEOPLE: { first: string; last: string; city: string; job: string; value: number; stage: number }[] = [
  { first: "Avery", last: "Sample", city: "Springfield", job: "Two-car garage, flake floor", value: 4200, stage: 0 },
  { first: "Jordan", last: "Example", city: "Riverton", job: "Basement, metallic floor", value: 7800, stage: 0 },
  { first: "Casey", last: "Demo", city: "Fairview", job: "One-car garage, solid color", value: 2900, stage: 1 },
  { first: "Riley", last: "Tester", city: "Springfield", job: "Workshop floor", value: 5100, stage: 1 },
  { first: "Morgan", last: "Placeholder", city: "Lakeside", job: "Three-car garage, flake floor", value: 6400, stage: 2 },
  { first: "Taylor", last: "Mockup", city: "Riverton", job: "Patio coating", value: 3300, stage: 2 },
  { first: "Quinn", last: "Fictional", city: "Fairview", job: "Showroom floor", value: 9600, stage: 3 },
  { first: "Devon", last: "Madeup", city: "Lakeside", job: "Laundry room floor", value: 2500, stage: 3 },
];

/**
 * Creates a separate practice business with its own sign-in and made-up
 * customers, for app reviewers and outside testers. Only the site owner may do
 * this. The new sign-in sees its own business only, never anyone else's.
 */
export async function createDemoAccount(
  actingUserId: string,
  input: { email: string; password: string },
): Promise<{ userId: string; locationId: string }> {
  if (!(await isSiteOwner(actingUserId))) throw new SetupError("Only the site owner can create a demo account.");
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new SetupError("Enter a valid email.");
  if (input.password.length < MIN_PASSWORD_LENGTH) {
    throw new SetupError(`Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`);
  }

  const context = await auth().$context;
  const passwordHash = await context.password.hash(input.password);

  return db().asSystem(async (client) => {
    const taken = await client.query("select 1 from auth.users where lower(email) = $1", [email]);
    if (taken.rowCount) throw new SetupError("That email already has a sign-in.");

    const user = await client.query(
      `insert into auth.users (name, email, "emailVerified") values ('Demo Tester', $1, true) returning id`,
      [email],
    );
    const userId = user.rows[0].id as string;
    await client.query(
      `insert into auth.accounts ("accountId", "providerId", "userId", password, "updatedAt")
       values ($1::text, 'credential', $1::uuid, $2, now())`,
      [userId, passwordHash],
    );
    const locationId = await seedPracticeBusiness(client, userId, email);
    return { userId, locationId };
  });
}

/**
 * Gives one person their own practice business (Demo Flooring Co, with
 * made-up customers and jobs) and makes them its admin. Used for demo
 * sign-ins.
 */
export async function seedPracticeBusiness(client: PoolClient, userId: string, email: string): Promise<string> {
    const location = await client.query(
      "insert into public.locations (name, email, timezone) values ('Demo Flooring Co', $1, 'America/Chicago') returning id",
      [email],
    );
    const locationId = location.rows[0].id as string;
    await client.query(
      "insert into public.location_users (location_id, user_id, role) values ($1, $2, 'admin')",
      [locationId, userId],
    );

    const pipeline = await client.query(
      "insert into public.pipelines (location_id, name) values ($1, 'Jobs') returning id",
      [locationId],
    );
    const pipelineId = pipeline.rows[0].id as string;
    const stageIds: string[] = [];
    for (const [position, name] of DEMO_STAGES.entries()) {
      const stage = await client.query(
        "insert into public.pipeline_stages (location_id, pipeline_id, name, position) values ($1, $2, $3, $4) returning id",
        [locationId, pipelineId, name, position],
      );
      stageIds.push(stage.rows[0].id as string);
    }
    for (const [index, person] of DEMO_PEOPLE.entries()) {
      const contact = await client.query(
        `insert into public.contacts (location_id, first_name, last_name, email, phone, city, source)
         values ($1, $2, $3, $4, $5, $6, 'Demo') returning id`,
        [
          locationId,
          person.first,
          person.last,
          `${person.first}.${person.last}@example.com`.toLowerCase(),
          `+1312555${String(100 + index).padStart(4, "0")}`,
          person.city,
        ],
      );
      await client.query(
        `insert into public.opportunities
           (location_id, name, contact_id, pipeline_id, pipeline_stage_id, status, monetary_value, source)
         values ($1, $2, $3, $4, $5, $6, $7, 'Demo')`,
        [
          locationId,
          person.job,
          contact.rows[0].id,
          pipelineId,
          stageIds[person.stage],
          person.stage === 3 ? "won" : "open",
          person.value,
        ],
      );
    }
    return locationId;
}

/**
 * Runs after Google or Apple creates a brand-new sign-in: that person gets
 * their own business, with no customers and one plain starter pipeline, and is its
 * admin. They never get access to anyone else's.
 */
export async function giveOwnBusiness(user: { id: string; name?: string | null; email: string }): Promise<void> {
  const email = user.email.toLowerCase();
  const name = user.name?.trim();
  await db().asSystem(async (client) => {
    const member = await client.query("select 1 from public.location_users where user_id = $1", [user.id]);
    if (member.rowCount) return;
    const location = await client.query(
      "insert into public.locations (name, email, timezone) values ($1, $2, 'America/Chicago') returning id",
      [name ? `${name}'s business` : "My business", email],
    );
    await client.query(
      "insert into public.location_users (location_id, user_id, role) values ($1, $2, 'admin')",
      [location.rows[0].id, user.id],
    );
    // A plain starting point they can rename, reorder or delete to fit their own business.
    await addStarterPipeline(client, location.rows[0].id);
  });
}
