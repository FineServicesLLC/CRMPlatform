import { runDueCampaigns } from "@/lib/campaigns";
import { db } from "@/lib/db";
import { runDueWorkflows } from "@/lib/workflows";

/**
 * A timer calls this every few minutes so "wait two days" steps happen on
 * time even when nobody has the app open. It takes no input and only does
 * work that is already due, so calling it early or often changes nothing.
 */
export async function POST() {
  const handled = await runDueWorkflows(db(), { limit: 25 });
  // Campaign messages that are due go out in the same pass.
  const sent = await runDueCampaigns(db());
  return Response.json({ handled, sent }, { headers: { "cache-control": "no-store" } });
}
