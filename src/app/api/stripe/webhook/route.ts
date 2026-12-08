import { db } from "@/lib/db";
import { handleStripeEvent, stripeSignatureMatches, stripeWebhookSecret } from "@/lib/stripe";

const MAX_BODY = 1024 * 1024;

/**
 * Stripe reports finished payments and account changes here. A report is
 * believed only when it carries Stripe's signature for this site's listener.
 */
export async function POST(request: Request) {
  const secret = stripeWebhookSecret();
  if (!secret) return new Response("Not set up", { status: 503 });
  const raw = await request.text();
  if (raw.length > MAX_BODY) return new Response("Too large", { status: 413 });
  if (!stripeSignatureMatches(secret, request.headers.get("stripe-signature"), raw)) return new Response("Forbidden", { status: 403 });
  let event: Record<string, unknown>;
  try {
    event = JSON.parse(raw);
  } catch {
    return new Response("Bad request", { status: 400 });
  }
  await handleStripeEvent(db(), event);
  return new Response("ok");
}
