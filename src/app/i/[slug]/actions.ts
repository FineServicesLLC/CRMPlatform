"use server";

import { db } from "@/lib/db";
import { answerEstimate } from "@/lib/invoices";

export type AnswerState = { answer?: "accepted" | "declined"; error?: string };

/** Public: the customer holding the link accepts or declines their estimate. */
export async function answerEstimateAction(_previous: AnswerState, form: FormData): Promise<AnswerState> {
  const slug = form.get("slug");
  const answer = form.get("answer");
  if (typeof slug !== "string" || (answer !== "accepted" && answer !== "declined")) return { error: "Something went wrong. Please try again." };
  const ok = await answerEstimate(db(), slug.slice(0, 60), answer);
  return ok ? { answer } : { error: "This estimate can no longer be answered here. Please call us." };
}
