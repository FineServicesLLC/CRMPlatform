import { db } from "@/lib/db";
import { MediaError, readPublicMedia, siteStore } from "@/lib/media";
import { mediaResponse } from "@/lib/media-response";

/** Public: a file whose owner switched on a link for it. Anyone holding the link can open it. */
export async function GET(_request: Request, { params }: RouteContext<"/m/[slug]">) {
  const { slug } = await params;
  try {
    const file = await readPublicMedia(db(), await siteStore(), slug);
    if (!file) return new Response("This link is no longer active.", { status: 404 });
    // Short-lived, so switching the link off takes effect within minutes.
    return mediaResponse(file, { download: false, cache: "private, max-age=300" });
  } catch (error) {
    if (error instanceof MediaError) return new Response(error.message, { status: 503 });
    throw error;
  }
}
