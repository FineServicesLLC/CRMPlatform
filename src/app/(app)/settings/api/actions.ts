"use server";

import { revalidatePath } from "next/cache";
import { ApiKeyError, createApiKey, revokeApiKey } from "@/lib/api-keys";
import { isId } from "@/lib/contacts";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";

export type KeyState = { error?: string; key?: string; name?: string };

/** Makes a key. The key travels back to the page once and is never stored readable. */
export async function createKeyAction(_previous: KeyState, form: FormData): Promise<KeyState> {
  const user = await requireUser();
  const raw = form.get("name");
  const name = typeof raw === "string" ? raw : "";
  try {
    const made = await createApiKey(db(), user, name);
    revalidatePath("/settings/api");
    return { key: made.key, name: name.trim() };
  } catch (error) {
    if (error instanceof ApiKeyError) return { error: error.message, name };
    throw error;
  }
}

export async function revokeKeyAction(form: FormData): Promise<void> {
  const user = await requireUser();
  const id = form.get("id");
  if (typeof id !== "string" || !isId(id)) return;
  try {
    await revokeApiKey(db(), user, id);
  } catch (error) {
    if (!(error instanceof ApiKeyError)) throw error;
  }
  revalidatePath("/settings/api");
}
