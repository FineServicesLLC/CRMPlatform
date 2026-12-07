import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { siteBase as base } from "@/lib/facebook-connect";
import { appKeys, callbackUrl, isProvider, PROVIDERS, signInUrl, STATE_COOKIE } from "@/lib/mailboxes";
import { currentUser } from "@/lib/session";

/** Sends an admin to Google or Microsoft to allow sending email and the calendar. */
export async function GET(_request: Request, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const settings = `${base()}/settings/integrations`;
  if (!isProvider(provider)) return NextResponse.redirect(settings);

  const user = await currentUser();
  if (!user) return NextResponse.redirect(`${base()}/sign-in`);
  if (user.role !== "admin") return NextResponse.redirect(settings);

  const keys = appKeys(provider);
  if (!keys) {
    const why = `${PROVIDERS[provider].label} sign-in is not switched on for this site yet.`;
    return NextResponse.redirect(`${settings}?mailbox=error&why=${encodeURIComponent(why)}`);
  }

  // A one-time value only this browser holds, so nobody else can finish a
  // sign-in they started and attach their mailbox to this business.
  const state = randomBytes(24).toString("hex");
  const response = NextResponse.redirect(signInUrl(provider, keys, callbackUrl(base(), provider), state));
  response.cookies.set(STATE_COOKIE, state, {
    httpOnly: true,
    secure: base().startsWith("https://"),
    sameSite: "lax",
    path: "/api/mailbox",
    maxAge: 600,
  });
  return response;
}
