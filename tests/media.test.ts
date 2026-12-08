import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createContact, type Actor } from "../src/lib/contacts";
import { createDb, type Db } from "../src/lib/db";
import * as media from "../src/lib/media";
import { mediaResponse } from "../src/lib/media-response";
import { createTestDb, seed, type Seed, type TestDb } from "./helpers/db";

let test: TestDb;
let db: Db;
let s: Seed;
let owner: Actor;
let rep: Actor;
let outsider: Actor;
let ada: string;
let theirs: string;
const store = media.memoryStore();

const bytes = (head: number[] | string, size = 64) => {
  const out = new Uint8Array(size);
  out.set(typeof head === "string" ? [...head].map((letter) => letter.charCodeAt(0)) : head);
  return out;
};
const JPEG = bytes([0xff, 0xd8, 0xff, 0xe0]);
const PNG = bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PDF = bytes("%PDF-1.7");

beforeAll(async () => {
  test = await createTestDb();
  s = await seed(test);
  db = createDb(test.url);
  owner = { userId: s.owner, locationId: s.locationA };
  rep = { userId: s.rep, locationId: s.locationA };
  outsider = { userId: s.outsider, locationId: s.locationB };
  ada = await createContact(db, owner, { firstName: "Ada", lastName: "Lovelace", phone: "3125550100" });
  theirs = await createContact(db, outsider, { firstName: "Olive", phone: "3125550199" });
});

afterAll(async () => {
  await db.end();
  await test.close();
});

describe("what a file is", () => {
  it("is decided by its first bytes, never its name", () => {
    expect(media.sniffType(JPEG)).toBe("image/jpeg");
    expect(media.sniffType(PNG)).toBe("image/png");
    expect(media.sniffType(bytes("GIF89a"))).toBe("image/gif");
    expect(media.sniffType(bytes("RIFF\0\0\0\0WEBP"))).toBe("image/webp");
    expect(media.sniffType(PDF)).toBe("application/pdf");
    expect(media.sniffType(bytes("<svg onload=alert(1)>"))).toBeNull();
    expect(media.sniffType(bytes("<!doctype html>"))).toBeNull();
    expect(media.sniffType(bytes("MZ"))).toBeNull();
    expect(media.sniffType(new Uint8Array(0))).toBeNull();
  });

  it("gets a tidy name with the ending that matches what it is", () => {
    expect(media.cleanName("IMG_2041.HEIC", "image/jpeg")).toBe("IMG_2041.jpg");
    expect(media.cleanName("C:\\Users\\mark\\floor  after.png", "image/png")).toBe("floor after.png");
    expect(media.cleanName("../../etc/passwd", "application/pdf")).toBe("passwd.pdf");
    expect(media.cleanName("invoice.pdf.exe", "application/pdf")).toBe("invoice.pdf.pdf");
    expect(media.cleanName("\u0000\n", "image/jpeg")).toBe("file.jpg");
    expect(media.formatSize(media.MAX_TOTAL_BYTES)).toBe("1 GB");
    expect(media.formatSize(media.MAX_FILE_BYTES)).toBe("4 MB");
    expect(media.formatSize(1536 * 1024)).toBe("1.5 MB");
  });
});

describe("keeping files", () => {
  let photo: string;

  it("keeps a photo under a contact, and anyone on the team can open it", async () => {
    photo = await media.uploadMedia(db, store, owner, { name: "garage after.jpeg", bytes: JPEG, contactId: ada });
    const list = await media.listMedia(db, owner);
    expect(list).toMatchObject({ count: 1, usedBytes: 64 });
    expect(list.files[0]).toMatchObject({ id: photo, name: "garage after.jpg", contentType: "image/jpeg", sizeBytes: 64, contactId: ada, contactName: "Ada Lovelace", publicSlug: null });
    const served = await media.readMedia(db, store, rep, photo);
    expect(served?.contentType).toBe("image/jpeg");
    expect([...served!.bytes.slice(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
  });

  it("refuses what is not a photo or PDF, too big, empty, or for someone else's contact", async () => {
    const before = store.size();
    await expect(media.uploadMedia(db, store, owner, { name: "x.jpg", bytes: bytes("<script>alert(1)</script>") })).rejects.toThrow(/Only photos/);
    await expect(media.uploadMedia(db, store, owner, { name: "x.jpg", bytes: new Uint8Array(0) })).rejects.toThrow(/empty/);
    await expect(media.uploadMedia(db, store, owner, { name: "big.jpg", bytes: bytes([0xff, 0xd8, 0xff], media.MAX_FILE_BYTES + 1) })).rejects.toThrow(/too big/);
    await expect(media.uploadMedia(db, store, owner, { name: "x.jpg", bytes: JPEG, contactId: theirs })).rejects.toThrow(/contact was not found/);
    await expect(media.uploadMedia(db, store, { userId: s.outsider, locationId: s.locationA }, { name: "x.jpg", bytes: JPEG })).rejects.toThrow(/cannot add files/);
    expect(store.size()).toBe(before);
    expect((await media.listMedia(db, owner)).count).toBe(1);
  });

  it("stops when the business's storage is full", async () => {
    await db.asSystem((client) =>
      client.query(
        `insert into media_files (location_id, name, content_type, size_bytes, storage_key) values ($1::uuid, 'filler.jpg', 'image/jpeg', $2, $1::text || '/' || repeat('a', 32))`,
        [s.locationA, media.MAX_TOTAL_BYTES - 100],
      ),
    );
    await expect(media.uploadMedia(db, store, owner, { name: "x.jpg", bytes: JPEG })).rejects.toThrow(/storage is full/);
    await db.asSystem((client) => client.query("delete from media_files where name = 'filler.jpg'"));
  });

  it("is invisible to another business", async () => {
    expect(await media.readMedia(db, store, outsider, photo)).toBeNull();
    expect((await media.listMedia(db, outsider)).count).toBe(0);
    await expect(media.renameMedia(db, outsider, photo, "mine")).rejects.toThrow(/not found/);
    await expect(media.setPublicLink(db, outsider, photo, true)).rejects.toThrow(/not found/);
    await expect(media.deleteMedia(db, store, outsider, photo)).rejects.toThrow(/Only an admin/);
    await expect(db.withUser(outsider.userId, (client) => client.query("update media_files set storage_key = storage_key"))).rejects.toThrow(/permission denied/);
  });

  it("renames, files under another contact, and filters by contact", async () => {
    const doc = await media.uploadMedia(db, store, owner, { name: "signed estimate.pdf", bytes: PDF });
    await media.renameMedia(db, rep, doc, "Lovelace signed estimate");
    // Someone limited to their own contacts cannot file under one they cannot see.
    await expect(media.fileUnderContact(db, rep, doc, ada)).rejects.toThrow(/contact was not found/);
    await media.fileUnderContact(db, owner, doc, ada);
    expect((await media.listMedia(db, owner, { contactId: ada })).files.map((file) => file.name).sort()).toEqual(["Lovelace signed estimate.pdf", "garage after.jpg"]);
    await media.fileUnderContact(db, rep, doc, "");
    expect((await media.listMedia(db, owner, { contactId: ada })).files).toHaveLength(1);
    await expect(media.fileUnderContact(db, owner, doc, theirs)).rejects.toThrow(/contact was not found/);
    await expect(media.renameMedia(db, owner, doc, "   ")).rejects.toThrow(/Give the file a name/);
  });

  it("is private until a link is switched on, and private again once it is off", async () => {
    const slug = await media.setPublicLink(db, rep, photo, true);
    expect(slug).toMatch(/^[a-z0-9]{30}$/);
    expect((await media.readPublicMedia(db, store, slug!))?.name).toBe("garage after.jpg");
    expect(await media.readPublicMedia(db, store, "a".repeat(30))).toBeNull();
    expect(await media.readPublicMedia(db, store, "../" + slug)).toBeNull();
    // Switching it on again makes a new link, so an old one that leaked stops working.
    const next = await media.setPublicLink(db, rep, photo, true);
    expect(next).not.toBe(slug);
    expect(await media.readPublicMedia(db, store, slug!)).toBeNull();
    await media.setPublicLink(db, rep, photo, false);
    expect(await media.readPublicMedia(db, store, next!)).toBeNull();
  });

  it("only an admin deletes, and the bytes go too", async () => {
    await expect(media.deleteMedia(db, store, rep, photo)).rejects.toThrow(/Only an admin/);
    const before = store.size();
    await media.deleteMedia(db, store, owner, photo);
    expect(store.size()).toBe(before - 1);
    expect(await media.readMedia(db, store, owner, photo)).toBeNull();
  });
});

describe("sending a file to a browser", () => {
  it("names the kind, forbids guessing and scripts, and keeps odd names safe", () => {
    const response = mediaResponse({ bytes: PDF, contentType: "application/pdf", name: 'quote "final"\r\n.pdf' }, { download: true, cache: "private" });
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-security-policy")).toContain("sandbox");
    const disposition = response.headers.get("content-disposition")!;
    expect(disposition.startsWith("attachment;")).toBe(true);
    expect(disposition).not.toMatch(/[\r\n]/);
    expect(disposition).toContain('filename="quote _final___.pdf"');
  });
});

describe("the folder store used for practice runs", () => {
  it("writes, reads and removes, and refuses keys that could leave its folder", async () => {
    const folder = await mkdtemp(path.join(tmpdir(), "media-"));
    const disk = media.diskStore(folder);
    const key = `${s.locationA}/${"ab".repeat(16)}`;
    await disk.put(key, PNG, "image/png");
    expect([...(await disk.get(key))!.slice(0, 4)]).toEqual([0x89, 0x50, 0x4e, 0x47]);
    await disk.remove(key);
    expect(await disk.get(key)).toBeNull();
    await expect(disk.put("../outside", PNG, "image/png")).rejects.toThrow(/bad file key/);
    await rm(folder, { recursive: true, force: true });
  });
});
