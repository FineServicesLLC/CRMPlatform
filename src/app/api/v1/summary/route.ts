import { connection } from "next/server";
import { withKey } from "@/lib/api-respond";
import { getDashboard } from "@/lib/dashboard";
import { db } from "@/lib/db";

/** The Dashboard's numbers: new leads, pipeline by stage, won and lost, tasks. Read-only. */
export async function GET(request: Request) {
  // Answered fresh for every call, never while the site is being built.
  await connection();
  return withKey(request, async (actor) => {
    const zone = await db().withUser(actor.userId, async (client) => {
      const result = await client.query("select timezone from locations where id = $1", [actor.locationId]);
      return (result.rows[0]?.timezone as string | null) ?? "America/Chicago";
    });
    return { asOf: new Date(), timezone: zone, ...(await getDashboard(db(), actor, zone)) };
  });
}
