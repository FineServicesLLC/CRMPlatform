import type { PoolClient } from "pg";
import { PushError, type PushNote, type PushSender } from "./apple-push";
import type { Actor } from "./contacts";
import type { Db } from "./db";
import { FacebookError } from "./facebook-leads";

/** The iPhones that get a notification from the app when a lead lands. Admins only, like the rest of lead alerts. */

const MAX_DEVICES = 20;

export type PushStatus = { phones: number; lastSentAt: Date | null; lastError: string | null };

async function requireAdmin(client: PoolClient, actor: Actor): Promise<void> {
  const row = await client.query("select 1 from location_users where location_id = $1 and user_id = $2 and role = 'admin'", [
    actor.locationId,
    actor.userId,
  ]);
  if (!row.rowCount) throw new FacebookError("Only an admin can get lead alerts.");
}

/** Turns alerts on for one phone, or keeps an existing one tied to the current sign-in. */
export async function addDevice(db: Db, actor: Actor, sessionId: string, rawToken: string): Promise<void> {
  const token = rawToken.trim().toLowerCase();
  if (!/^[0-9a-f]{64,200}$/.test(token)) throw new FacebookError("This iPhone did not give a usable address. Try again.");
  await db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    const others = await client.query("select count(*)::int as n from push_devices where location_id = $1 and token <> $2", [actor.locationId, token]);
    if (others.rows[0].n >= MAX_DEVICES) throw new FacebookError("Too many phones get alerts already. Turn one off first.");
    await client.query(
      `insert into push_devices (token, location_id, user_id, session_id) values ($1, $2, $3, $4)
       on conflict (token) do update set
         date_added = case when push_devices.location_id = excluded.location_id then push_devices.date_added else now() end,
         location_id = excluded.location_id, user_id = excluded.user_id, session_id = excluded.session_id`,
      [token, actor.locationId, actor.userId, sessionId],
    );
  });
}

export async function removeDevice(db: Db, actor: Actor, token: string): Promise<void> {
  await db.asSystem((client) => client.query("delete from push_devices where token = $1 and user_id = $2", [token.trim().toLowerCase(), actor.userId]));
}

export async function getPushStatus(db: Db, actor: Actor): Promise<PushStatus> {
  return db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    const row = await client.query(
      `select count(*)::int as phones, max(last_sent_at) as last_sent_at,
              (array_agg(last_error order by date_updated desc) filter (where last_error is not null))[1] as last_error
         from push_devices where location_id = $1`,
      [actor.locationId],
    );
    const { phones, last_sent_at, last_error } = row.rows[0];
    return { phones, lastSentAt: last_sent_at, lastError: last_error };
  });
}

/** Sends to each phone, notes how it went, and forgets phones Apple says are gone. */
export async function sendToPhones(db: Db, tokens: string[], note: PushNote, push: PushSender): Promise<{ sent: number; problems: string[] }> {
  const results = await Promise.all(
    tokens.map(async (token) => {
      try {
        await push(token, note);
        return { token, error: null, gone: false };
      } catch (error) {
        return {
          token,
          error: error instanceof Error ? error.message.slice(0, 200) : "could not be sent",
          gone: error instanceof PushError && error.gone,
        };
      }
    }),
  );
  await db.asSystem(async (client) => {
    for (const { token, error, gone } of results) {
      if (gone) await client.query("delete from push_devices where token = $1", [token]);
      else
        await client.query("update push_devices set last_sent_at = case when $2::text is null then now() else last_sent_at end, last_error = $2 where token = $1", [
          token,
          error,
        ]);
    }
  });
  return {
    sent: results.filter((result) => !result.error).length,
    problems: [...new Set(results.flatMap((result) => (result.error ? [`iPhone: ${result.error}`] : [])))],
  };
}

/** Sends a made-up alert to this person's own phones, to prove it works. */
export async function sendTestPush(db: Db, actor: Actor, push: PushSender): Promise<void> {
  const tokens = await db.asSystem(async (client) => {
    await requireAdmin(client, actor);
    const rows = await client.query("select token from push_devices where location_id = $1 and user_id = $2", [actor.locationId, actor.userId]);
    return rows.rows.map((row) => row.token as string);
  });
  if (!tokens.length) throw new FacebookError("Turn on alerts on your iPhone first.");
  const note = { id: "test", title: "Test: new lead alert", body: "New Facebook leads will show up like this.", path: "/contacts" };
  const { problems } = await sendToPhones(db, tokens, note, push);
  if (problems.length) throw new FacebookError(problems.join(" "));
}
