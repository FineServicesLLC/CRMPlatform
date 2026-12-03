import { db } from "@/lib/db";
import { exportContactsCsv, exportEverything, exportOpportunitiesCsv, ExportError } from "@/lib/export";
import { currentUser } from "@/lib/session";

/** Sends the business's data as a file download. Admins only. */
export async function GET(request: Request) {
  const user = await currentUser();
  if (!user) return new Response("Sign in first.", { status: 401 });
  const actor = { userId: user.userId, locationId: user.locationId };
  const what = new URL(request.url).searchParams.get("what") ?? "everything";
  const day = new Date().toISOString().slice(0, 10);

  const file = (body: string, name: string, type: string) =>
    new Response(body, {
      headers: {
        "content-type": `${type}; charset=utf-8`,
        "content-disposition": `attachment; filename="${name}"`,
        "cache-control": "no-store",
      },
    });

  try {
    if (what === "contacts") return file(await exportContactsCsv(db(), actor), `contacts-${day}.csv`, "text/csv");
    if (what === "opportunities") {
      return file(await exportOpportunitiesCsv(db(), actor), `opportunities-${day}.csv`, "text/csv");
    }
    if (what === "everything") {
      return file(JSON.stringify(await exportEverything(db(), actor), null, 1), `everything-${day}.json`, "application/json");
    }
    return new Response("Unknown export.", { status: 400 });
  } catch (error) {
    if (error instanceof ExportError) return new Response(error.message, { status: 403 });
    throw error;
  }
}
