import { db } from "@/lib/db";
import { followLink } from "@/lib/reputation";

/** Public: the link in a review request. Notes the tap, then passes the customer on to the review page. */
export async function GET(_request: Request, { params }: RouteContext<"/r/[slug]">) {
  const { slug } = await params;
  const target = await followLink(db(), slug);
  if (!target) return new Response("This link is no longer active.", { status: 404, headers: { "content-type": "text/plain" } });
  return new Response(null, { status: 302, headers: { location: target, "cache-control": "no-store", "referrer-policy": "no-referrer" } });
}
