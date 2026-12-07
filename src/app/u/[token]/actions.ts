"use server";

import { unsubscribe } from "@/lib/campaigns";
import { db } from "@/lib/db";

export type UnsubscribeState = { done?: boolean; error?: string };

/** Public: anyone holding the link can press this, so the link itself is the proof. */
export async function unsubscribeAction(_previous: UnsubscribeState, form: FormData): Promise<UnsubscribeState> {
  const token = form.get("token");
  const ok = typeof token === "string" && (await unsubscribe(db(), token.slice(0, 200), process.env.DATABASE_URL ?? ""));
  return ok ? { done: true } : { error: "This link is no longer active." };
}
