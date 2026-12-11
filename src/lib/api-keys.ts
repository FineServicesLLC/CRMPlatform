import { createHash, randomBytes } from "node:crypto";
import type { Actor } from "./contacts";
import type { Db } from "./db";

/**
 * Read-only keys for outside helpers. A key is shown once when it is made;
 * after that only its fingerprint exists. Every read done with a key runs as
 * the admin who made it, so row level security still decides what it sees.
 */

export class ApiKeyError extends Error {}

export type ApiKeySummary = {
  id: string;
  name: string;
  prefix: string;
  createdBy: string | null;
  dateAdded: Date;
  lastUsedAt: Date | null;
  revokedAt: Date | null;
};

const PREFIX = "phq_";
const MAX_ACTIVE = 5;
const KEY_SHAPE = /^phq_[A-Za-z0-9_-]{43}$/;

const fingerprint = (key: string) => createHash("sha256").update(key).digest("hex");

async function requireAdmin(db: Db, actor: Actor): Promise<void> {
  const role = await db.withUser(actor.userId, async (client) => {
    const result = await client.query(
      "select role from location_users where user_id = $1 and location_id = $2",
      [actor.userId, actor.locationId],
    );
    return result.rows[0]?.role as string | undefined;
  });
  if (role !== "admin") throw new ApiKeyError("Only an admin can manage keys.");
}

/** Makes a key and returns it. This is the only time the key itself exists outside its holder. */
export async function createApiKey(db: Db, actor: Actor, rawName: string): Promise<{ id: string; key: string }> {
  await requireAdmin(db, actor);
  const name = rawName.trim();
  if (!name) throw new ApiKeyError("Give the key a name, such as who will use it.");
  if (name.length > 60) throw new ApiKeyError("Use a name of 60 characters or fewer.");
  const key = PREFIX + randomBytes(32).toString("base64url");
  return db.asSystem(async (client) => {
    const active = await client.query(
      "select count(*)::int as n from api_keys where location_id = $1 and revoked_at is null",
      [actor.locationId],
    );
    if (active.rows[0].n >= MAX_ACTIVE) {
      throw new ApiKeyError(`A business can have ${MAX_ACTIVE} working keys. Turn one off first.`);
    }
    const made = await client.query(
      `insert into api_keys (location_id, created_by, name, key_hash, key_prefix)
       values ($1, $2, $3, $4, $5) returning id`,
      [actor.locationId, actor.userId, name, fingerprint(key), key.slice(0, 8)],
    );
    return { id: made.rows[0].id as string, key };
  });
}

export async function listApiKeys(db: Db, actor: Actor): Promise<ApiKeySummary[]> {
  await requireAdmin(db, actor);
  return db.asSystem(async (client) => {
    const result = await client.query(
      `select k.id, k.name, k.key_prefix, u.name as created_by, k.date_added, k.last_used_at, k.revoked_at
         from api_keys k left join users u on u.id = k.created_by
        where k.location_id = $1 order by k.revoked_at is not null, k.date_added desc`,
      [actor.locationId],
    );
    return result.rows.map((row) => ({
      id: row.id,
      name: row.name,
      prefix: row.key_prefix,
      createdBy: row.created_by,
      dateAdded: row.date_added,
      lastUsedAt: row.last_used_at,
      revokedAt: row.revoked_at,
    }));
  });
}

/** Turns a key off for good. */
export async function revokeApiKey(db: Db, actor: Actor, id: string): Promise<void> {
  await requireAdmin(db, actor);
  await db.asSystem((client) =>
    client.query(
      "update api_keys set revoked_at = now() where id = $1 and location_id = $2 and revoked_at is null",
      [id, actor.locationId],
    ),
  );
}

/**
 * Who a key acts for, or null when the key is unknown, turned off, or its
 * maker no longer belongs to the business.
 */
export async function actorForKey(db: Db, key: string): Promise<Actor | null> {
  if (!KEY_SHAPE.test(key)) return null;
  return db.asSystem(async (client) => {
    const found = await client.query(
      `select k.id, k.location_id, k.created_by, k.last_used_at
         from api_keys k
         join location_users lu on lu.user_id = k.created_by and lu.location_id = k.location_id
        where k.key_hash = $1 and k.revoked_at is null`,
      [fingerprint(key)],
    );
    const row = found.rows[0];
    if (!row) return null;
    // Written at most once a minute so a busy helper does not rewrite the row on every call.
    if (!row.last_used_at || Date.now() - new Date(row.last_used_at).getTime() > 60000) {
      await client.query("update api_keys set last_used_at = now() where id = $1", [row.id]);
    }
    return { userId: row.created_by as string, locationId: row.location_id as string };
  });
}

/** Reads the key from an "Authorization: Bearer ..." header. */
export async function actorForRequest(db: Db, request: Request): Promise<Actor | null> {
  const header = request.headers.get("authorization") ?? "";
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match ? actorForKey(db, match[1]) : null;
}
