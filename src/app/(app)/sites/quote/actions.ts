"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionFormState } from "@/components/action-form";
import { db } from "@/lib/db";
import * as quotes from "@/lib/quotes";
import { requireUser } from "@/lib/session";
import { WorkflowError } from "@/lib/workflows";

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

async function actor() {
  const user = await requireUser();
  return { userId: user.userId, locationId: user.locationId };
}

export async function saveQuotePageAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  const packages = [0, 1, 2, 3, 4].map((index) => ({
    name: text(form, `name${index}`),
    low: text(form, `low${index}`),
    high: text(form, `high${index}`),
    blurb: text(form, `blurb${index}`),
  }));
  try {
    await quotes.saveQuotePage(db(), await actor(), {
      isActive: text(form, "isActive") === "on",
      headline: text(form, "headline"),
      intro: text(form, "intro"),
      packages,
      minimumJob: text(form, "minimumJob"),
      visitName: text(form, "visitName"),
      calendarId: text(form, "calendarId"),
      visitDays: form.getAll("visitDays").map(String),
      firstStart: text(form, "firstStart"),
      lastStart: text(form, "lastStart"),
      visitMinutes: text(form, "visitMinutes"),
      noticeHours: text(form, "noticeHours"),
      daysAhead: text(form, "daysAhead"),
      terms: text(form, "terms"),
      thanks: text(form, "thanks"),
      tag: text(form, "tag"),
      stageId: text(form, "stageId"),
    });
  } catch (error) {
    if (error instanceof quotes.QuoteError) return { error: error.message };
    throw error;
  }
  refresh();
  // Keep what was typed on screen: this form shows saved values, not blanks.
  return {};
}

export async function createFollowUpAction(): Promise<void> {
  let id: string;
  try {
    id = await quotes.createFollowUpWorkflow(db(), await actor());
  } catch (error) {
    if (error instanceof WorkflowError) redirect("/automation");
    throw error;
  }
  redirect(`/automation/${id}`);
}
