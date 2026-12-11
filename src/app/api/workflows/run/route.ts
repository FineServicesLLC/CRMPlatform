import { runDueCampaigns } from "@/lib/campaigns";
import { db } from "@/lib/db";
import { refreshAnswers } from "@/lib/facebook-leads";
import { refreshStaleProfiles } from "@/lib/google-profile";
import { appKeys } from "@/lib/mailboxes";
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
  // Google profile numbers that have gone stale are read again, a few at a time.
  try {
    await refreshStaleProfiles(db(), appKeys("google"), (url, init) => fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(8000) }));
  } catch (error) {
    if (!(error instanceof Error && /timeout|aborted|fetch failed/i.test(error.message))) throw error;
  }
  // Facebook leads saved with bare choice keys ("o2") get their real answers, once each.
  try {
    await refreshAnswers(db(), (url, init) => fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(8000) }), null, false, 10);
  } catch (error) {
    if (!(error instanceof Error && /timeout|aborted|fetch failed/i.test(error.message))) throw error;
  }
  return Response.json({ handled, sent }, { headers: { "cache-control": "no-store" } });
}
