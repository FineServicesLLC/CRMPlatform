"use server";

import { headers } from "next/headers";
import { signingSecret } from "@/lib/auth";
import { db } from "@/lib/db";
import { bookQuote, getPublicQuote, type Booking, type Slot } from "@/lib/quotes";
import { kickWorkflows } from "@/lib/workflow-kick";

/** Public: anyone with the link can send this, so everything is checked in `bookQuote`. */
export async function bookQuoteAction(values: Record<string, string>): Promise<Booking & { slots?: Slot[] }> {
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(values ?? {})) {
    if (typeof value === "string" && key.length <= 40) clean[key] = value.slice(0, 2500);
  }
  const requestHeaders = await headers();
  const sender =
    requestHeaders.get("x-nf-client-connection-ip") ?? requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const answer = await bookQuote(db(), clean.slug ?? "", clean, { sender, salt: signingSecret(process.env.DATABASE_URL ?? "") });
  if (answer.ok) {
    // A booking may start a workflow (a confirmation text, say); do its first steps straight away.
    kickWorkflows();
    return answer;
  }
  if (answer.slotsChanged) {
    const fresh = await getPublicQuote(db(), clean.slug ?? "");
    return { ...answer, slots: fresh?.slots ?? [] };
  }
  return answer;
}
