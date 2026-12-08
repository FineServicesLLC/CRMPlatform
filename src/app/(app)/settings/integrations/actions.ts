"use server";

import { refresh } from "next/cache";
import { AiError, connectAi, disconnectAi } from "@/lib/ai";
import { db } from "@/lib/db";
import { disconnectMailbox, MailboxError, setCalendarSync } from "@/lib/mailboxes";
import { requireUser } from "@/lib/session";
import { disconnectStripe, StripeError } from "@/lib/stripe";

export type IntegrationFormState = { error?: string; saved?: string };

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

async function actor() {
  const user = await requireUser();
  return { userId: user.userId, locationId: user.locationId };
}

export async function connectAiAction(_previous: IntegrationFormState, form: FormData): Promise<IntegrationFormState> {
  const who = await actor();
  try {
    await connectAi(db(), who, { provider: text(form, "provider"), apiKey: text(form, "apiKey"), model: text(form, "model") });
  } catch (error) {
    if (error instanceof AiError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: "Connected." };
}

export async function disconnectAiAction(form: FormData): Promise<void> {
  try {
    await disconnectAi(db(), await actor(), text(form, "provider"));
  } catch (error) {
    if (!(error instanceof AiError)) throw error;
  }
  refresh();
}

export async function disconnectMailboxAction(): Promise<void> {
  try {
    await disconnectMailbox(db(), await actor());
  } catch (error) {
    if (!(error instanceof MailboxError)) throw error;
  }
  refresh();
}

export async function setCalendarSyncAction(form: FormData): Promise<void> {
  try {
    await setCalendarSync(db(), await actor(), text(form, "on") === "true");
  } catch (error) {
    if (!(error instanceof MailboxError)) throw error;
  }
  refresh();
}

export async function disconnectStripeAction(): Promise<void> {
  try {
    await disconnectStripe(db(), await actor());
  } catch (error) {
    if (!(error instanceof StripeError)) throw error;
  }
  refresh();
}
