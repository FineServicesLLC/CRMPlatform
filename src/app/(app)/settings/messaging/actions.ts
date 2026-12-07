"use server";

import { refresh } from "next/cache";
import { db } from "@/lib/db";
import { siteBase } from "@/lib/facebook-connect";
import {
  chooseQuoNumber,
  disconnectEmail,
  disconnectQuo,
  saveEmail,
  saveQuoKey,
  sendTestEmail,
  ServiceError,
  type Fetcher,
} from "@/lib/message-services";
import { requireUser } from "@/lib/session";

export type ServiceFormState = { error?: string; saved?: string };

const outside: Fetcher = (url, init) => fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(8000) });

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

type Who = { userId: string; locationId: string; email: string };

async function attempt(run: (who: Who) => Promise<string>): Promise<ServiceFormState> {
  const user = await requireUser();
  let saved: string;
  try {
    saved = await run({ userId: user.userId, locationId: user.locationId, email: user.email });
  } catch (error) {
    if (error instanceof ServiceError) return { error: error.message };
    if (error instanceof Error && /timeout|aborted|fetch failed/i.test(error.message)) {
      return { error: "The service did not answer in time. Try again in a minute." };
    }
    throw error;
  }
  refresh();
  return { saved };
}

export async function saveQuoKeyAction(_previous: ServiceFormState, form: FormData): Promise<ServiceFormState> {
  return attempt(async (who) => {
    await saveQuoKey(db(), who, text(form, "apiKey"), outside, siteBase());
    return "Saved.";
  });
}

export async function chooseQuoNumberAction(_previous: ServiceFormState, form: FormData): Promise<ServiceFormState> {
  return attempt(async (who) => {
    await chooseQuoNumber(db(), who, text(form, "numberId"), outside, siteBase());
    return "Connected.";
  });
}

export async function saveEmailAction(_previous: ServiceFormState, form: FormData): Promise<ServiceFormState> {
  return attempt(async (who) => {
    await saveEmail(db(), who, { apiKey: text(form, "apiKey"), from: text(form, "from"), replyTo: text(form, "replyTo") });
    return "Saved.";
  });
}

export async function testEmailAction(): Promise<ServiceFormState> {
  return attempt(async (who) => {
    await sendTestEmail(db(), who, who.email, outside);
    return `A test email is on its way to ${who.email}.`;
  });
}

export async function disconnectQuoAction(): Promise<void> {
  const user = await requireUser();
  if (user.role !== "admin") return;
  await disconnectQuo(db(), { userId: user.userId, locationId: user.locationId }, outside);
  refresh();
}

export async function disconnectEmailAction(): Promise<void> {
  const user = await requireUser();
  if (user.role !== "admin") return;
  await disconnectEmail(db(), { userId: user.userId, locationId: user.locationId });
  refresh();
}
