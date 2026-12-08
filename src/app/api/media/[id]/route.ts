import { db } from "@/lib/db";
import { MediaError, readMedia, siteStore } from "@/lib/media";
import { mediaResponse } from "@/lib/media-response";
import { currentUser } from "@/lib/session";

/** A stored file, for someone signed in to the business that owns it. */
export async function GET(request: Request, { params }: RouteContext<"/api/media/[id]">) {
  const user = await currentUser();
  if (!user) return new Response("Sign in first", { status: 401 });
  const { id } = await params;
  try {
    const file = await readMedia(db(), await siteStore(), { userId: user.userId, locationId: user.locationId }, id);
    if (!file) return new Response("Not found", { status: 404 });
    return mediaResponse(file, { download: new URL(request.url).searchParams.has("download"), cache: "private, max-age=86400, immutable" });
  } catch (error) {
    if (error instanceof MediaError) return new Response(error.message, { status: 503 });
    throw error;
  }
}
