import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { getApp, loginUrl, redirectUri, siteBase as base, STATE_COOKIE } from "@/lib/facebook-connect";
import { currentUser } from "@/lib/session";

/** Sends an admin to Facebook to allow the connection. */
export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.redirect(`${base()}/sign-in`);
  const settings = `${base()}/settings/facebook`;
  if (user.role !== "admin") return NextResponse.redirect(settings);
  const app = await getApp(db(), { userId: user.userId, locationId: user.locationId });
  if (!app) return NextResponse.redirect(`${settings}?fb=error&why=${encodeURIComponent("Save your Meta app's ID and secret first.")}`);

  // A one-time value only this browser holds, so nobody else can finish a
  // sign-in they started and attach their Page to this business.
  const state = randomBytes(24).toString("hex");
  const response = NextResponse.redirect(loginUrl(app, redirectUri(), state));
  response.cookies.set(STATE_COOKIE, state, {
    httpOnly: true,
    secure: base().startsWith("https://"),
    sameSite: "lax",
    path: "/api/facebook/oauth",
    maxAge: 600,
  });
  return response;
}
