"use server";

import { refresh } from "next/cache";
import { db } from "@/lib/db";
import * as media from "@/lib/media";
import { requireUser } from "@/lib/session";

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

export type UploadResult = { ok: boolean; error?: string };

/** Keeps one file. The uploader sends files one at a time so each stays under the host's size limit. */
export async function uploadMediaAction(form: FormData): Promise<UploadResult> {
  const user = await requireUser();
  const file = form.get("file");
  if (!(file instanceof File)) return { ok: false, error: "No file arrived. Try again." };
  if (file.size > media.MAX_FILE_BYTES) return { ok: false, error: `Too big. Each file can be up to ${media.formatSize(media.MAX_FILE_BYTES)}.` };
  try {
    await media.uploadMedia(db(), await media.siteStore(), user, {
      name: file.name,
      bytes: new Uint8Array(await file.arrayBuffer()),
      contactId: text(form, "contactId"),
    });
  } catch (error) {
    if (error instanceof media.MediaError) return { ok: false, error: error.message };
    throw error;
  }
  refresh();
  return { ok: true };
}

async function step(run: (user: Awaited<ReturnType<typeof requireUser>>) => Promise<void>): Promise<void> {
  const user = await requireUser();
  try {
    await run(user);
  } catch (error) {
    if (!(error instanceof media.MediaError)) throw error;
  }
  refresh();
}

export async function renameMediaAction(form: FormData): Promise<void> {
  await step((user) => media.renameMedia(db(), user, text(form, "id"), text(form, "name")));
}

export async function fileUnderContactAction(form: FormData): Promise<void> {
  await step((user) => media.fileUnderContact(db(), user, text(form, "id"), text(form, "contactId")));
}

export async function setPublicLinkAction(form: FormData): Promise<void> {
  await step(async (user) => {
    await media.setPublicLink(db(), user, text(form, "id"), text(form, "on") === "true");
  });
}

export async function deleteMediaAction(form: FormData): Promise<void> {
  await step(async (user) => media.deleteMedia(db(), await media.siteStore(), user, text(form, "id")));
}
