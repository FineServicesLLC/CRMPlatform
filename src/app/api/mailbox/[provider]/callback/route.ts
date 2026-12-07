import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { siteBase as base } from "@/lib/facebook-connect";
import { appKeys, callbackUrl, completeSignIn, isProvider, MailboxError, PROVIDERS, STATE_COOKIE, type Fetcher } from "@/lib/mailboxes";
import { currentUser } from "@/lib/session";

const outside: Fetcher = (url, init) => fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(8000) });

const same = (a: string, b: string) => {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
};

/** Google or Microsoft sends the person back here after they allow (or refuse) the connection. */
export async function GET(request: NextRequest, { params }: { params: Promise<{ provider: string }> }) {
  const { provider } = await params;
  const settings = `${base()}/settings/integrations`;
  const back = (query: string) => {
    const response = NextResponse.redirect(`${settings}?${query}`);
    response.cookies.set(STATE_COOKIE, "", { path: "/api/mailbox", maxAge: 0 });
    return response;
  };
  const failed = (why: string) => back(`mailbox=error&why=${encodeURIComponent(why)}`);
  if (!isProvider(provider)) return NextResponse.redirect(settings);
  const label = PROVIDERS[provider].label;

  const user = await currentUser();
  if (!user) return NextResponse.redirect(`${base()}/sign-in`);
  if (user.role !== "admin") return failed("Only an admin can connect a mailbox.");

  const query = request.nextUrl.searchParams;
  const expected = request.cookies.get(STATE_COOKIE)?.value ?? "";
  if (!expected || !same(expected, query.get("state") ?? "")) {
    return failed(`That sign-in did not start here, or it took too long. Press Connect ${label} again.`);
  }
  if (query.get("error")) return back("mailbox=cancelled");

  const keys = appKeys(provider);
  if (!keys) return failed(`${label} sign-in is not switched on for this site yet.`);

  try {
    await completeSignIn(
      db(),
      { userId: user.userId, locationId: user.locationId },
      provider,
      { code: query.get("code") ?? "", redirectUri: callbackUrl(base(), provider), keys },
      outside,
    );
    return back("mailbox=connected");
  } catch (error) {
    if (error instanceof MailboxError) return failed(error.message);
    if (error instanceof Error && /timeout|aborted|fetch failed/i.test(error.message)) {
      return failed(`${label} did not answer in time. Try again in a minute.`);
    }
    throw error;
  }
}
