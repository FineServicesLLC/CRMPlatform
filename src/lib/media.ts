import { randomBytes } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Actor } from "./contacts";
import type { Db } from "./db";

/**
 * Media Storage: the business's photos and documents.
 *
 * The database keeps the list (name, kind, size, which contact). The bytes
 * live in a file store: the host's own blob storage when deployed, a folder
 * on disk for practice runs, and memory in tests.
 */

export class MediaError extends Error {}

export type FileStore = {
  put: (key: string, bytes: Uint8Array, contentType: string) => Promise<void>;
  get: (key: string) => Promise<Uint8Array | null>;
  remove: (key: string) => Promise<void>;
};

export const KINDS: Record<string, { label: string; extension: string }> = {
  "image/jpeg": { label: "Photo", extension: "jpg" },
  "image/png": { label: "Picture", extension: "png" },
  "image/webp": { label: "Picture", extension: "webp" },
  "image/gif": { label: "Picture", extension: "gif" },
  "application/pdf": { label: "PDF", extension: "pdf" },
};
/** One upload passes through the host's request limit, so each file is capped. */
export const MAX_FILE_BYTES = 4 * 1024 * 1024;
/** What one business may keep in total. */
export const MAX_TOTAL_BYTES = 1024 * 1024 * 1024;

const isId = (value: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const isSlug = (value: string) => /^[a-z0-9]{20,40}$/.test(value);

/** What the file really is, judged from its first bytes, never from its name. */
export function sniffType(bytes: Uint8Array): string | null {
  const starts = (...values: number[]) => values.every((value, index) => bytes[index] === value);
  const ascii = (from: number, word: string) => [...word].every((letter, index) => bytes[from + index] === letter.charCodeAt(0));
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (ascii(0, "GIF87a") || ascii(0, "GIF89a")) return "image/gif";
  if (ascii(0, "RIFF") && ascii(8, "WEBP")) return "image/webp";
  if (ascii(0, "%PDF-")) return "application/pdf";
  return null;
}

export function formatSize(bytes: number): string {
  if (bytes >= 1024 ** 3) return `${(bytes / 1024 ** 3).toFixed(bytes % 1024 ** 3 ? 1 : 0)} GB`;
  if (bytes >= 1024 ** 2) return `${(bytes / 1024 ** 2).toFixed(bytes % 1024 ** 2 ? 1 : 0)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** A tidy display name: no folders, no control characters, the right ending. */
export function cleanName(raw: string, contentType: string): string {
  const base = (raw.split(/[\\/]/).pop() ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 150);
  const extension = KINDS[contentType]?.extension ?? "bin";
  const stem = base.replace(/\.[A-Za-z0-9]{1,5}$/, "").trim() || "file";
  return `${stem}.${extension}`;
}

export type MediaFile = {
  id: string;
  name: string;
  contentType: string;
  sizeBytes: number;
  contactId: string | null;
  contactName: string | null;
  publicSlug: string | null;
  dateAdded: Date;
};

const COLUMNS = `m.id, m.name, m.content_type, m.size_bytes, m.contact_id, m.public_slug, m.date_added,
  (select coalesce(c.name, c.email::text, c.phone) from contacts c where c.id = m.contact_id and c.deleted_at is null) as contact_name`;

type Row = { id: string; name: string; content_type: string; size_bytes: number; contact_id: string | null; contact_name: string | null; public_slug: string | null; date_added: Date };
const toFile = (row: Row): MediaFile => ({
  id: row.id,
  name: row.name,
  contentType: row.content_type,
  sizeBytes: row.size_bytes,
  contactId: row.contact_id,
  contactName: row.contact_name,
  publicSlug: row.public_slug,
  dateAdded: row.date_added,
});

export type MediaList = { files: MediaFile[]; usedBytes: number; count: number };

/** The business's files, newest first, optionally only one contact's. */
export async function listMedia(db: Db, actor: Actor, filter: { contactId?: string } = {}, limit = 200): Promise<MediaList> {
  const contactId = filter.contactId && isId(filter.contactId) ? filter.contactId : null;
  return db.withUser(actor.userId, async (client) => {
    const files = await client.query(
      `select ${COLUMNS} from media_files m
        where m.location_id = $1 and ($2::uuid is null or m.contact_id = $2)
        order by m.date_added desc, m.id limit $3`,
      [actor.locationId, contactId, limit],
    );
    const total = await client.query("select coalesce(sum(size_bytes), 0)::bigint as used, count(*)::int as count from media_files where location_id = $1", [
      actor.locationId,
    ]);
    return { files: files.rows.map(toFile), usedBytes: Number(total.rows[0].used), count: total.rows[0].count };
  });
}

export type UploadInput = { name: string; bytes: Uint8Array; contactId?: string };

/** Keeps one uploaded file. The kind is decided by the bytes themselves. */
export async function uploadMedia(db: Db, store: FileStore, actor: Actor, input: UploadInput): Promise<string> {
  const { bytes } = input;
  if (!bytes.byteLength) throw new MediaError("That file is empty.");
  if (bytes.byteLength > MAX_FILE_BYTES) throw new MediaError(`That file is too big. Each file can be up to ${formatSize(MAX_FILE_BYTES)}.`);
  const contentType = sniffType(bytes);
  if (!contentType) throw new MediaError("Only photos (JPG, PNG, WebP, GIF) and PDFs can be kept here.");
  const contactId = input.contactId && isId(input.contactId) ? input.contactId : null;
  const key = `${actor.locationId}/${randomBytes(16).toString("hex")}`;

  // Checked as the person first, so nothing is stored for someone who may not add files.
  await db.withUser(actor.userId, async (client) => {
    const member = await client.query("select 1 from location_users where location_id = $1 and user_id = $2", [actor.locationId, actor.userId]);
    if (!member.rowCount) throw new MediaError("You cannot add files to this business.");
    const used = await client.query("select coalesce(sum(size_bytes), 0)::bigint as used from media_files where location_id = $1", [actor.locationId]);
    if (Number(used.rows[0].used) + bytes.byteLength > MAX_TOTAL_BYTES) {
      throw new MediaError(`Your storage is full (${formatSize(MAX_TOTAL_BYTES)}). Delete some files to make room.`);
    }
    if (contactId) {
      const contact = await client.query("select 1 from contacts where id = $1 and location_id = $2 and deleted_at is null", [contactId, actor.locationId]);
      if (!contact.rowCount) throw new MediaError("That contact was not found.");
    }
  });
  await store.put(key, bytes, contentType);
  try {
    return await db.withUser(actor.userId, async (client) => {
      const made = await client.query(
        `insert into media_files (location_id, contact_id, name, content_type, size_bytes, storage_key, uploaded_by)
         values ($1, $2, $3, $4, $5, $6, $7) returning id`,
        [actor.locationId, contactId, cleanName(input.name, contentType), contentType, bytes.byteLength, key, actor.userId],
      );
      return made.rows[0].id as string;
    });
  } catch (error) {
    // Do not leave bytes behind that no list entry points to.
    await store.remove(key).catch(() => undefined);
    throw error;
  }
}

export type Served = { bytes: Uint8Array; contentType: string; name: string };

async function serve(store: FileStore, row: { storage_key: string; content_type: string; name: string } | undefined): Promise<Served | null> {
  if (!row) return null;
  const bytes = await store.get(row.storage_key);
  return bytes ? { bytes, contentType: row.content_type, name: row.name } : null;
}

/** A file's bytes for someone signed in to that business. */
export async function readMedia(db: Db, store: FileStore, actor: Actor, id: string): Promise<Served | null> {
  if (!isId(id)) return null;
  const row = await db.withUser(actor.userId, (client) =>
    client.query("select storage_key, content_type, name from media_files where id = $1 and location_id = $2", [id, actor.locationId]),
  );
  return serve(store, row.rows[0]);
}

/** A file's bytes for anyone holding its public link. */
export async function readPublicMedia(db: Db, store: FileStore, slug: string): Promise<Served | null> {
  if (!isSlug(slug)) return null;
  const row = await db.asSystem((client) => client.query("select storage_key, content_type, name from media_files where public_slug = $1", [slug]));
  return serve(store, row.rows[0]);
}

export async function renameMedia(db: Db, actor: Actor, id: string, rawName: string): Promise<void> {
  if (!isId(id)) throw new MediaError("That file was not found.");
  await db.withUser(actor.userId, async (client) => {
    const found = await client.query("select content_type from media_files where id = $1 and location_id = $2", [id, actor.locationId]);
    if (!found.rows[0]) throw new MediaError("That file was not found.");
    if (!rawName.trim()) throw new MediaError("Give the file a name.");
    await client.query("update media_files set name = $2 where id = $1", [id, cleanName(rawName, found.rows[0].content_type)]);
  });
}

/** Files it under a contact, or under no one. */
export async function fileUnderContact(db: Db, actor: Actor, id: string, contactId: string): Promise<void> {
  if (!isId(id) || (contactId && !isId(contactId))) throw new MediaError("That file was not found.");
  await db.withUser(actor.userId, async (client) => {
    if (contactId) {
      const contact = await client.query("select 1 from contacts where id = $1 and location_id = $2 and deleted_at is null", [contactId, actor.locationId]);
      if (!contact.rowCount) throw new MediaError("That contact was not found.");
    }
    const moved = await client.query("update media_files set contact_id = $3 where id = $1 and location_id = $2", [id, actor.locationId, contactId || null]);
    if (!moved.rowCount) throw new MediaError("That file was not found.");
  });
}

/** Switches the public link on (a fresh hard-to-guess link each time) or off. */
export async function setPublicLink(db: Db, actor: Actor, id: string, on: boolean): Promise<string | null> {
  if (!isId(id)) throw new MediaError("That file was not found.");
  const slug = on ? randomBytes(15).toString("hex") : null;
  const changed = await db.withUser(actor.userId, (client) =>
    client.query("update media_files set public_slug = $3 where id = $1 and location_id = $2", [id, actor.locationId, slug]),
  );
  if (!changed.rowCount) throw new MediaError("That file was not found.");
  return slug;
}

/** Deletes a file for good: the list entry and the bytes. Admins only. */
export async function deleteMedia(db: Db, store: FileStore, actor: Actor, id: string): Promise<void> {
  if (!isId(id)) throw new MediaError("That file was not found.");
  const gone = await db.withUser(actor.userId, (client) =>
    client.query("delete from media_files where id = $1 and location_id = $2 returning storage_key", [id, actor.locationId]),
  );
  if (!gone.rowCount) throw new MediaError("Only an admin can delete a file.");
  await store.remove(gone.rows[0].storage_key).catch(() => undefined);
}

// ------------------------------------------------------------ file stores

/** Keeps files in memory. For tests. */
export function memoryStore(): FileStore & { size: () => number } {
  const kept = new Map<string, Uint8Array>();
  return {
    put: async (key, bytes) => void kept.set(key, bytes),
    get: async (key) => kept.get(key) ?? null,
    remove: async (key) => void kept.delete(key),
    size: () => kept.size,
  };
}

/** Keeps files in a folder on disk. For practice runs on a developer's machine. */
export function diskStore(folder: string): FileStore {
  const at = (key: string) => {
    if (!/^[0-9a-f-]{36}\/[0-9a-f]{32}$/.test(key)) throw new Error("bad file key");
    return path.join(folder, key);
  };
  return {
    put: async (key, bytes) => {
      await mkdir(path.dirname(at(key)), { recursive: true });
      await writeFile(at(key), bytes);
    },
    get: async (key) => {
      try {
        return new Uint8Array(await readFile(at(key)));
      } catch {
        return null;
      }
    },
    remove: async (key) => rm(at(key), { force: true }),
  };
}

/**
 * The file store this site runs on: the host's blob storage when deployed,
 * or the folder named by MEDIA_DIR on a developer's machine.
 */
export async function siteStore(env: Record<string, string | undefined> = process.env): Promise<FileStore> {
  if (env.MEDIA_DIR) return diskStore(env.MEDIA_DIR);
  const { getStore } = await import("@netlify/blobs");
  // Read back what was just written: a fresh upload must show at once.
  const run = async <T>(work: (store: ReturnType<typeof getStore>) => Promise<T>): Promise<T> => {
    try {
      return await work(getStore({ name: "media", consistency: "strong" }));
    } catch (error) {
      if (error instanceof Error && error.name === "MissingBlobsEnvironmentError") throw new MediaError("File storage is not available on this host.");
      throw error;
    }
  };
  return {
    put: (key, bytes, contentType) =>
      run(async (store) => {
        await store.set(key, new Blob([bytes as BlobPart]), { metadata: { contentType } });
      }),
    get: (key) =>
      run(async (store) => {
        const found = await store.get(key, { type: "arrayBuffer" });
        return found ? new Uint8Array(found) : null;
      }),
    remove: (key) => run((store) => store.delete(key)),
  };
}
