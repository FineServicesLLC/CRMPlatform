import { connection } from "next/server";
import { withKey } from "@/lib/api-respond";
import { listLeads } from "@/lib/api-read";
import { db } from "@/lib/db";

/**
 * Contacts, newest first, with their latest job and any Facebook form
 * answers. Optional: ?since=2026-12-01 (or a full date and time) and
 * ?limit=1..200 (50 when left out). Read-only.
 */
export async function GET(request: Request) {
  // Answered fresh for every call, never while the site is being built.
  await connection();
  const params = new URL(request.url).searchParams;
  const rawSince = params.get("since");
  const since = rawSince ? new Date(rawSince) : null;
  if (since && Number.isNaN(since.getTime())) {
    return Response.json({ error: "since must be a date, for example 2026-12-01" }, { status: 400 });
  }
  return withKey(request, async (actor) => {
    const leads = await listLeads(db(), actor, { since, limit: Number(params.get("limit") ?? 50) });
    return { count: leads.length, leads };
  });
}
