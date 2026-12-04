import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { completeLogin, redirectUri, siteBase as base, STATE_COOKIE } from "@/lib/facebook-connect";
import { FacebookError, type Fetcher } from "@/lib/facebook-leads";
import { currentUser } from "@/lib/session";

const graph: Fetcher = (url, init) => fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(8000) });

const same = (a: string, b: string) => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

/** Facebook sends the person back here after they allow (or refuse) the connection. */
export async function GET(request: NextRequest) {
  const settings = `${base()}/settings/facebook`;
  const back = (query: string) => {
    const response = NextResponse.redirect(`${settings}?${query}`);
    response.cookies.set(STATE_COOKIE, "", { path: "/api/facebook/oauth", maxAge: 0 });
    return response;
  };
  const failed = (why: string) => back(`fb=error&why=${encodeURIComponent(why)}`);

  const user = await currentUser();
  if (!user) return NextResponse.redirect(`${base()}/sign-in`);
  if (user.role !== "admin") return failed("Only an admin can connect Facebook.");

  const params = request.nextUrl.searchParams;
  const expected = request.cookies.get(STATE_COOKIE)?.value ?? "";
  if (!expected || !same(expected, params.get("state") ?? "")) {
    return failed("That sign-in did not start here, or it took too long. Press Connect with Facebook again.");
  }
  if (params.get("error")) return back("fb=cancelled");

  try {
    const result = await completeLogin(
      db(),
      { userId: user.userId, locationId: user.locationId },
      { code: params.get("code") ?? "", redirectUri: redirectUri() },
      graph,
    );
    return back("connected" in result ? "fb=connected" : "fb=choose");
  } catch (error) {
    if (error instanceof FacebookError) return failed(error.message);
    if (error instanceof Error && /timeout|aborted|fetch failed/i.test(error.message)) {
      return failed("Facebook did not answer in time. Try again in a minute.");
    }
    throw error;
  }
}
