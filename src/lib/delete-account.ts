import type { Db } from "./db";
import { appleClientSecret, appleSettings, type AppleSettings } from "./social-sign-in";

/**
 * Lets a person delete their own sign-in from inside the app, as the App Store
 * requires of any app where people can make an account (guideline 5.1.1(v)).
 *
 * - A business that only they belong to is deleted with them, with all its
 *   contacts, messages and history (everything hangs off the business and is
 *   removed by the database's cascades).
 * - A business shared with others stays; they just leave it. If they are its
 *   only admin, they must make someone else an admin first, so nobody is left
 *   with a business no one can manage.
 * - The site owner (admin of the very first business, which holds the site's
 *   own settings) cannot delete their account here.
 * - When they signed in with Apple, the Apple sign-in is revoked too, as Apple
 *   asks.
 */

export class DeleteAccountError extends Error {}

import { CONFIRM_WORD } from "./delete-account-shared";

export { CONFIRM_WORD };

export type DeletePlan = {
  /** Businesses that will be deleted because nobody else is in them. */
  deletes: string[];
  /** Businesses they will leave, which stay for the rest of the team. */
  leaves: string[];
  /** Why it cannot be done right now, or null. */
  blocked: string | null;
};

type Membership = { id: string; name: string; role: "admin" | "user"; members: number; admins: number; first: boolean };

async function memberships(db: Db, userId: string): Promise<Membership[]> {
  return db.asSystem(async (client) => {
    const result = await client.query(
      `select l.id, l.name, lu.role,
              (select count(*)::int from location_users o where o.location_id = l.id) as members,
              (select count(*)::int from location_users o where o.location_id = l.id and o.role = 'admin') as admins,
              l.id = (select id from locations order by date_added, id limit 1) as first
         from location_users lu join locations l on l.id = lu.location_id
        where lu.user_id = $1
        order by lu.date_added`,
      [userId],
    );
    return result.rows as Membership[];
  });
}

/** What deleting this person's account would do. */
export async function planAccountDeletion(db: Db, userId: string): Promise<DeletePlan> {
  const list = await memberships(db, userId);
  const plan: DeletePlan = { deletes: [], leaves: [], blocked: null };
  for (const m of list) {
    if (m.first && m.role === "admin") {
      plan.blocked = "This is the site owner's account, which runs the whole site, so it can't be deleted here.";
    } else if (m.members <= 1) {
      plan.deletes.push(m.name);
    } else if (m.role === "admin" && m.admins <= 1) {
      plan.blocked ??= `You're the only admin of ${m.name}. Make someone else an admin in Settings > Team first, or remove the other team members.`;
      plan.leaves.push(m.name);
    } else {
      plan.leaves.push(m.name);
    }
  }
  return plan;
}

export type Revoker = (refreshToken: string, settings: AppleSettings) => Promise<void>;

/** Tells Apple to forget this app's access for the person. Best effort. */
export const revokeWithApple: Revoker = async (token, settings) => {
  const body = new URLSearchParams({
    client_id: settings.servicesId,
    client_secret: appleClientSecret(settings),
    token,
    token_type_hint: "refresh_token",
  });
  await fetch("https://appleid.apple.com/auth/revoke", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(5000),
  });
};

/**
 * Deletes the person's sign-in, their own businesses, and their place in any
 * shared one. `confirm` must be the word DELETE, typed by them.
 */
export async function deleteAccount(
  db: Db,
  userId: string,
  confirm: string,
  options: { revoke?: Revoker; env?: Record<string, string | undefined> } = {},
): Promise<{ deleted: string[] }> {
  if (confirm.trim().toUpperCase() !== CONFIRM_WORD) throw new DeleteAccountError(`Type ${CONFIRM_WORD} to confirm.`);
  const plan = await planAccountDeletion(db, userId);
  if (plan.blocked) throw new DeleteAccountError(plan.blocked);

  const appleTokens = await db.asSystem(async (client) => {
    // One deletion at a time per business, so two people leaving a shared
    // business at once cannot both count the other as still there.
    await client.query("select pg_advisory_xact_lock(hashtext('delete-account'))");
    const again = await client.query(
      `select l.id,
              (select count(*)::int from location_users o where o.location_id = l.id) as members
         from location_users lu join locations l on l.id = lu.location_id
        where lu.user_id = $1`,
      [userId],
    );
    const tokens = await client.query(
      `select "refreshToken" from auth.accounts where "userId" = $1 and "providerId" = 'apple' and "refreshToken" is not null`,
      [userId],
    );
    for (const row of again.rows as { id: string; members: number }[]) {
      if (row.members <= 1) await deleteBusiness(client, row.id);
    }
    await client.query("delete from team_invites where user_id = $1", [userId]);
    // Cascades to sessions, sign-in methods, public.users and memberships.
    await client.query("delete from auth.users where id = $1", [userId]);
    return (tokens.rows as { refreshToken: string }[]).map((r) => r.refreshToken);
  });

  const apple = appleSettings(options.env);
  if (apple && appleTokens.length) {
    const revoke = options.revoke ?? revokeWithApple;
    await Promise.all(appleTokens.map((t) => revoke(t, apple).catch(() => undefined)));
  }
  return { deleted: plan.deletes };
}

/**
 * Removes a business and everything in it. A few links are "restrict" so a
 * single stage or plan can't be deleted while in use; those rows are cleared
 * first so the business-wide cascade never trips over them.
 */
async function deleteBusiness(client: import("pg").PoolClient, locationId: string) {
  await client.query("delete from memberships where location_id = $1", [locationId]);
  await client.query("delete from opportunities where location_id = $1", [locationId]);
  await client.query("delete from locations where id = $1", [locationId]);
}
