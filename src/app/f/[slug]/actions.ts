"use server";

import { headers } from "next/headers";
import { signingSecret } from "@/lib/auth";
import { db } from "@/lib/db";
import { submitForm } from "@/lib/forms";
import { kickWorkflows } from "@/lib/workflow-kick";

export type PublicFormState = { error?: string; thanks?: string };

/** Public: anyone with the link can send this, so everything is checked in `submitForm`. */
export async function submitFormAction(_previous: PublicFormState, form: FormData): Promise<PublicFormState> {
  const values: Record<string, string> = {};
  for (const [key, value] of form.entries()) {
    if (typeof value === "string" && key.length <= 40) values[key] = value.slice(0, 2500);
  }
  const requestHeaders = await headers();
  const sender =
    requestHeaders.get("x-nf-client-connection-ip") ?? requestHeaders.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";
  const answer = await submitForm(db(), values.slug ?? "", values, {
    sender,
    salt: signingSecret(process.env.DATABASE_URL ?? ""),
  });
  if (!answer.ok) return { error: answer.error };
  // A new lead may start a workflow; do its first steps straight away.
  kickWorkflows();
  return { thanks: answer.thanks };
}
