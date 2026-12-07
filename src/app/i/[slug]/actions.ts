"use server";

import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { siteBase } from "@/lib/facebook-connect";
import { answerEstimate } from "@/lib/invoices";
import { createCheckout, StripeError, stripeKey } from "@/lib/stripe";

export type AnswerState = { answer?: "accepted" | "declined"; error?: string };

/** Public: the customer holding the link accepts or declines their estimate. */
export async function answerEstimateAction(_previous: AnswerState, form: FormData): Promise<AnswerState> {
  const slug = form.get("slug");
  const answer = form.get("answer");
  if (typeof slug !== "string" || (answer !== "accepted" && answer !== "declined")) return { error: "Something went wrong. Please try again." };
  const ok = await answerEstimate(db(), slug.slice(0, 60), answer);
  return ok ? { answer } : { error: "This estimate can no longer be answered here. Please call us." };
}

export type PayState = { error?: string };

/** Public: the customer holding the link goes to Stripe's page to pay what is still owed. */
export async function payInvoiceAction(_previous: PayState, form: FormData): Promise<PayState> {
  const slug = form.get("slug");
  const key = stripeKey();
  if (typeof slug !== "string" || !key) return { error: "Paying by card is not available right now. Please call us." };
  let url: string;
  try {
    url = await createCheckout(
      db(),
      slug.slice(0, 60),
      key,
      (address, init) => fetch(address, { ...init, cache: "no-store", signal: AbortSignal.timeout(15000) }),
      siteBase(),
    );
  } catch (error) {
    if (error instanceof StripeError) return { error: error.message };
    if (error instanceof Error && /timeout|aborted|fetch failed/i.test(error.message)) return { error: "The payment page did not open in time. Please try again." };
    throw error;
  }
  redirect(url);
}
