import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { siteBase as base } from "@/lib/facebook-connect";
import { currentUser } from "@/lib/session";
import { refreshAccount, StripeError, stripeKey, type Fetcher } from "@/lib/stripe";

const outside: Fetcher = (url, init) => fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(15000) });

/** Stripe sends the admin back here after its sign-up questions. Checks with Stripe what was finished. */
export async function GET() {
  const settings = `${base()}/settings/integrations`;
  const user = await currentUser();
  if (!user) return NextResponse.redirect(`${base()}/sign-in`);
  const key = stripeKey();
  if (!key || user.role !== "admin") return NextResponse.redirect(settings);
  try {
    const account = await refreshAccount(db(), user.locationId, key, outside);
    return NextResponse.redirect(`${settings}?stripe=${account?.chargesEnabled ? "connected" : "unfinished"}`);
  } catch (error) {
    if (error instanceof StripeError || (error instanceof Error && /timeout|aborted|fetch failed/i.test(error.message))) {
      return NextResponse.redirect(`${settings}?stripe=unfinished`);
    }
    throw error;
  }
}
