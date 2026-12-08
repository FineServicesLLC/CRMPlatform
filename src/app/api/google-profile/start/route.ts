import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { siteBase as base } from "@/lib/facebook-connect";
import { PROFILE_STATE_COOKIE, profileCallbackUrl, profileSignInUrl } from "@/lib/google-profile";
import { appKeys } from "@/lib/mailboxes";
import { currentUser } from "@/lib/session";

/** Sends an admin to Google to allow reading the business's Google profile. */
export async function GET() {
  const page = `${base()}/reputation`;
  const user = await currentUser();
  if (!user) return NextResponse.redirect(`${base()}/sign-in`);
  if (user.role !== "admin") return NextResponse.redirect(page);
  const keys = appKeys("google");
  if (!keys) return NextResponse.redirect(`${page}?google=error&why=${encodeURIComponent("Google sign-in is not switched on for this site yet.")}`);

  // A one-time value only this browser holds, so nobody else can finish this sign-in.
  const state = randomBytes(24).toString("hex");
  const response = NextResponse.redirect(profileSignInUrl(keys, profileCallbackUrl(base()), state));
  response.cookies.set(PROFILE_STATE_COOKIE, state, {
    httpOnly: true,
    secure: base().startsWith("https://"),
    sameSite: "lax",
    path: "/api/google-profile",
    maxAge: 600,
  });
  return response;
}
