import { createHash, randomBytes } from "node:crypto";
import { auth, MIN_PASSWORD_LENGTH } from "./auth";
import type { Actor } from "./contacts";
import type { Db } from "./db";
import { INVITE_DAYS, ROLES, type Role } from "./team-shared";

export { INVITE_DAYS, ROLES, type Role };

/**
 * The people who work in a business, and adding new ones.
 *
 * An admin adds someone by name and email and picks what they can do. That
 * makes their login right away (with no password yet) and returns an invite
 * link to send them. The link lets them choose a password; Google and Apple
 * sign-in also work for that email straight away, because those only ever sign
 * in people who already have a login.
 *
 * A login belongs to one business. An email already used by another business
 * (the demo account, for one) cannot be added, so nobody ends up seeing two
 * businesses' customers.
 */

export class TeamError extends Error {}

export type Member = {
  userId: string;
  name: string;
  email: string;
  role: Role;
  /** "invited" until they first sign in, by password, Google or Apple. */
  status: "active" | "invited";
  isYou: boolean;
  dateAdded: Date;
  /** When their newest unused invite link stops working, if they have one. */
  inviteExpiresAt: Date | null;
};

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TOKEN = /^[A-Za-z0-9_-]{32}$/;

const fingerprint = (token: string) => createHash("sha256").update(token).digest("hex");

async function roleOf(db: Db, actor: Actor): Promise<Role | undefined> {
  return db.withUser(actor.userId, async (client) => {
    const result = await client.query("select role from location_users where user_id = $1 and location_id = $2", [
      actor.userId,
      actor.locationId,
    ]);
    return result.rows[0]?.role as Role | undefined;
  });
}

async function requireAdmin(db: Db, actor: Actor): Promise<void> {
  if ((await roleOf(db, actor)) !== "admin") throw new TeamError("Only an admin can change the team.");
}

/** Everyone in the business: admins first, then by name. Anyone on the team can see the list. */
export async function listTeam(db: Db, actor: Actor, now: Date = new Date()): Promise<Member[]> {
  if (!(await roleOf(db, actor))) throw new TeamError("You are not on this team.");
  return db.asSystem(async (client) => {
    const result = await client.query(
      `select lu.user_id, coalesce(nullif(btrim(u.name), ''), u.email::text) as name, u.email::text as email,
              lu.role::text as role, lu.date_added,
              exists (select 1 from auth.accounts a where a."userId" = lu.user_id) as signed_in,
              (select max(i.expires_at) from team_invites i
                where i.user_id = lu.user_id and i.location_id = lu.location_id
                  and i.used_at is null and i.expires_at > $2) as invite_expires_at
         from location_users lu join users u on u.id = lu.user_id
        where lu.location_id = $1
        order by lu.role = 'admin' desc, lower(coalesce(nullif(btrim(u.name), ''), u.email::text)), lu.user_id`,
      [actor.locationId, now],
    );
    return result.rows.map((row) => ({
      userId: row.user_id,
      name: row.name,
      email: row.email,
      role: row.role as Role,
      status: row.signed_in ? "active" : "invited",
      isYou: row.user_id === actor.userId,
      dateAdded: row.date_added,
      inviteExpiresAt: row.invite_expires_at,
    }));
  });
}

export async function getMember(db: Db, actor: Actor, userId: string): Promise<Member | undefined> {
  if (!UUID.test(userId)) return undefined;
  return (await listTeam(db, actor)).find((member) => member.userId === userId);
}

export type InviteInput = { name: string; email: string; role: string };

/**
 * Adds someone to the business and returns the secret for their invite link
 * (none for someone coming back who already has a sign-in). The secret exists
 * only here; the database keeps a fingerprint of it.
 */
export async function inviteMember(
  db: Db,
  actor: Actor,
  input: InviteInput,
  now: Date = new Date(),
): Promise<{ userId: string; token: string | null }> {
  await requireAdmin(db, actor);
  const name = input.name.replace(/\s+/g, " ").trim().slice(0, 120);
  const email = input.email.trim().toLowerCase();
  if (!name) throw new TeamError("Enter their name.");
  if (!EMAIL.test(email)) throw new TeamError("Enter a valid email.");
  if (!Object.hasOwn(ROLES, input.role)) throw new TeamError("Choose what they can do.");

  return db.asSystem(async (client) => {
    // Two admins adding the same email at once must not both make a login.
    await client.query("select pg_advisory_xact_lock(hashtext('team-invite:' || $1))", [email]);
    const existing = await client.query(
      `select u.id,
              exists (select 1 from public.location_users lu where lu.user_id = u.id and lu.location_id = $2) as here,
              exists (select 1 from public.location_users lu where lu.user_id = u.id and lu.location_id <> $2) as elsewhere
         from auth.users u where lower(u.email) = $1`,
      [email, actor.locationId],
    );
    let userId: string;
    const found = existing.rows[0];
    if (found?.here) throw new TeamError("That email is already on your team.");
    if (found?.elsewhere) {
      throw new TeamError("That email already signs in to a different business. Use another email for them.");
    }
    if (found) {
      // Someone removed from the team earlier, coming back.
      userId = found.id;
      await client.query(`update auth.users set name = $2, "updatedAt" = now() where id = $1`, [userId, name]);
    } else {
      const made = await client.query(
        `insert into auth.users (name, email, "emailVerified") values ($1, $2, false) returning id`,
        [name, email],
      );
      userId = made.rows[0].id;
    }
    await client.query("insert into public.location_users (location_id, user_id, role) values ($1, $2, $3)", [
      actor.locationId,
      userId,
      input.role,
    ]);
    // Someone coming back who already has a sign-in just signs in as before.
    const signedIn = await client.query(`select 1 from auth.accounts where "userId" = $1`, [userId]);
    return { userId, token: signedIn.rowCount ? null : await issueInvite(client, actor, userId, now) };
  });
}

type Client = Parameters<Parameters<Db["asSystem"]>[0]>[0];

/** Makes a fresh invite link for someone, so any earlier link stops working. */
async function issueInvite(client: Client, actor: Actor, userId: string, now: Date): Promise<string> {
  await client.query("delete from team_invites where user_id = $1 and location_id = $2 and used_at is null", [
    userId,
    actor.locationId,
  ]);
  const token = randomBytes(24).toString("base64url");
  await client.query(
    `insert into team_invites (location_id, user_id, token_hash, expires_at, created_by)
     values ($1, $2, $3, $4::timestamptz + make_interval(days => $5), $6)`,
    [actor.locationId, userId, fingerprint(token), now, INVITE_DAYS, actor.userId],
  );
  return token;
}

/**
 * A new invite link for someone who has not signed in yet (the first one was
 * lost, or ran out). Once they have signed in there is no link: a link that
 * sets a password must never take over an account that is already in use.
 */
export async function newInviteLink(db: Db, actor: Actor, userId: string, now: Date = new Date()): Promise<string> {
  await requireAdmin(db, actor);
  const member = await getMember(db, actor, userId);
  if (!member) throw new TeamError("That person is not on your team.");
  if (member.status === "active") throw new TeamError(`${member.name} has already signed in, so they do not need a link.`);
  return db.asSystem((client) => issueInvite(client, actor, userId, now));
}

/** Makes someone an admin or a team member. There must always be an admin left. */
export async function setRole(db: Db, actor: Actor, userId: string, role: string): Promise<void> {
  await requireAdmin(db, actor);
  if (!Object.hasOwn(ROLES, role)) throw new TeamError("Choose what they can do.");
  if (userId === actor.userId) throw new TeamError("Ask another admin to change what you can do.");
  const member = await getMember(db, actor, userId);
  if (!member) throw new TeamError("That person is not on your team.");
  await db.asSystem((client) =>
    client.query("update location_users set role = $3 where location_id = $1 and user_id = $2", [
      actor.locationId,
      userId,
      role,
    ]),
  );
}

/**
 * Takes someone off the team. They are signed out everywhere at once and can
 * no longer open the business. Their login stays (with no business), so the
 * notes and jobs they worked on keep their name, and they can be added again.
 */
export async function removeMember(db: Db, actor: Actor, userId: string): Promise<void> {
  await requireAdmin(db, actor);
  if (userId === actor.userId) throw new TeamError("You cannot remove yourself. Ask another admin.");
  const member = await getMember(db, actor, userId);
  if (!member) throw new TeamError("That person is not on your team.");
  await db.asSystem(async (client) => {
    await client.query("delete from team_invites where user_id = $1 and location_id = $2", [userId, actor.locationId]);
    await client.query("delete from location_users where user_id = $1 and location_id = $2", [userId, actor.locationId]);
    const elsewhere = await client.query("select 1 from location_users where user_id = $1 limit 1", [userId]);
    if (!elsewhere.rowCount) await client.query(`delete from auth.sessions where "userId" = $1`, [userId]);
  });
}

export type Invite = { name: string; email: string; businessName: string };

/**
 * What the join screen shows for a link, or undefined when the link is
 * unknown, used, expired, for someone no longer on the team, or for someone
 * who has already signed in.
 */
export async function findInvite(db: Db, token: string, now: Date = new Date()): Promise<Invite | undefined> {
  if (!TOKEN.test(token)) return undefined;
  return db.asSystem(async (client) => {
    const result = await client.query(
      `select u.name, u.email::text as email, l.name as business_name
         from team_invites i
         join location_users lu on lu.user_id = i.user_id and lu.location_id = i.location_id
         join auth.users u on u.id = i.user_id
         join locations l on l.id = i.location_id
        where i.token_hash = $1 and i.used_at is null and i.expires_at > $2
          and not exists (select 1 from auth.accounts a where a."userId" = i.user_id)`,
      [fingerprint(token), now],
    );
    const row = result.rows[0];
    return row ? { name: row.name, email: row.email, businessName: row.business_name } : undefined;
  });
}

/** Sets the invited person's password from their link. Returns their email so they can be signed in. */
export async function acceptInvite(db: Db, token: string, password: string, now: Date = new Date()): Promise<string> {
  if (password.length < MIN_PASSWORD_LENGTH) {
    throw new TeamError(`Use a password of at least ${MIN_PASSWORD_LENGTH} characters.`);
  }
  if (!TOKEN.test(token)) throw new TeamError("This invite link does not work any more. Ask for a new one.");
  const context = await auth().$context;
  const passwordHash = await context.password.hash(password);
  return db.asSystem(async (client) => {
    const result = await client.query(
      `select i.id, i.user_id, u.email::text as email
         from team_invites i
         join location_users lu on lu.user_id = i.user_id and lu.location_id = i.location_id
         join auth.users u on u.id = i.user_id
        where i.token_hash = $1 and i.used_at is null and i.expires_at > $2
        for update of i`,
      [fingerprint(token), now],
    );
    const invite = result.rows[0];
    if (!invite) throw new TeamError("This invite link does not work any more. Ask for a new one.");
    const signedIn = await client.query(`select 1 from auth.accounts where "userId" = $1`, [invite.user_id]);
    if (signedIn.rowCount) throw new TeamError("You have already signed in. Use the sign-in screen.");
    await client.query(
      `insert into auth.accounts ("accountId", "providerId", "userId", password, "updatedAt")
       values ($1::text, 'credential', $1::uuid, $2, now())`,
      [invite.user_id, passwordHash],
    );
    // Opening the emailed or texted link shows they hold that address.
    await client.query(`update auth.users set "emailVerified" = true, "updatedAt" = now() where id = $1`, [
      invite.user_id,
    ]);
    await client.query("update team_invites set used_at = $2 where id = $1", [invite.id, now]);
    return invite.email as string;
  });
}
