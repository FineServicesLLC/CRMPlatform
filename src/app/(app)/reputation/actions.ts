"use server";

import { refresh } from "next/cache";
import type { ActionFormState } from "@/components/action-form";
import { db } from "@/lib/db";
import * as reputation from "@/lib/reputation";
import { requireUser } from "@/lib/session";

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

async function attempt(run: () => Promise<void>, clear: boolean): Promise<ActionFormState> {
  try {
    await run();
  } catch (error) {
    if (error instanceof reputation.ReputationError) return { error: error.message };
    throw error;
  }
  refresh();
  return clear ? { saved: Date.now() } : {};
}

export async function saveReputationAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  const user = await requireUser();
  return attempt(
    () =>
      reputation.saveSettings(db(), user, {
        reviewLink: text(form, "reviewLink"),
        smsBody: text(form, "smsBody"),
        emailSubject: text(form, "emailSubject"),
        emailBody: text(form, "emailBody"),
      }),
    false,
  );
}

export async function sendReviewRequestAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  const user = await requireUser();
  return attempt(() => reputation.sendRequest(db(), user, text(form, "contactId"), text(form, "channel")), true);
}
