import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { siteBase as base } from "@/lib/facebook-connect";
import { currentUser } from "@/lib/session";
import { startOnboarding, StripeError, stripeKey, type Fetcher } from "@/lib/stripe";

const outside: Fetcher = (url, init) => fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(15000) });

/** Sends an admin to Stripe's own sign-up page to connect the business's account. */
export async function GET() {
  const settings = `${base()}/settings/integrations`;
  const failed = (why: string) => NextResponse.redirect(`${settings}?stripe=error&why=${encodeURIComponent(why)}`);
  const user = await currentUser();
  if (!user) return NextResponse.redirect(`${base()}/sign-in`);
  if (user.role !== "admin") return NextResponse.redirect(settings);
  const key = stripeKey();
  if (!key) return failed("Stripe is not switched on for this site yet.");
  try {
    return NextResponse.redirect(await startOnboarding(db(), { userId: user.userId, locationId: user.locationId }, key, outside, base()));
  } catch (error) {
    if (error instanceof StripeError) return failed(error.message);
    if (error instanceof Error && /timeout|aborted|fetch failed/i.test(error.message)) return failed("Stripe did not answer in time. Try again in a minute.");
    throw error;
  }
}
