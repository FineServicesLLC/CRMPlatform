import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { siteBase as base } from "@/lib/facebook-connect";
import { completeProfileSignIn, PROFILE_STATE_COOKIE, profileCallbackUrl, ProfileError, type Fetcher } from "@/lib/google-profile";
import { appKeys } from "@/lib/mailboxes";
import { currentUser } from "@/lib/session";

const outside: Fetcher = (url, init) => fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(8000) });

const same = (a: string, b: string) => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

/** Google sends the admin back here after they allow (or refuse) the connection. */
export async function GET(request: NextRequest) {
  const page = `${base()}/reputation`;
  const back = (query: string) => {
    const response = NextResponse.redirect(`${page}?${query}`);
    response.cookies.set(PROFILE_STATE_COOKIE, "", { path: "/api/google-profile", maxAge: 0 });
    return response;
  };
  const failed = (why: string) => back(`google=error&why=${encodeURIComponent(why)}`);

  const user = await currentUser();
  if (!user) return NextResponse.redirect(`${base()}/sign-in`);
  if (user.role !== "admin") return failed("Only an admin can connect the Google profile.");

  const query = request.nextUrl.searchParams;
  const expected = request.cookies.get(PROFILE_STATE_COOKIE)?.value ?? "";
  if (!expected || !same(expected, query.get("state") ?? "")) return failed("That sign-in did not start here, or it took too long. Press Connect again.");
  if (query.get("error")) return back("google=cancelled");
  const keys = appKeys("google");
  if (!keys) return failed("Google sign-in is not switched on for this site yet.");

  try {
    await completeProfileSignIn(
      db(),
      { userId: user.userId, locationId: user.locationId },
      { code: query.get("code") ?? "", redirectUri: profileCallbackUrl(base()), keys },
      outside,
    );
    return back("google=connected");
  } catch (error) {
    if (error instanceof ProfileError) return failed(error.message);
    if (error instanceof Error && /timeout|aborted|fetch failed/i.test(error.message)) return failed("Google did not answer in time. Try again in a minute.");
    throw error;
  }
}
