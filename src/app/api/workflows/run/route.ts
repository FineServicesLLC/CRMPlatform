import { runDueCampaigns } from "@/lib/campaigns";
import { db } from "@/lib/db";
import { siteBase } from "@/lib/facebook-connect";
import { refreshAnswers, retryPending } from "@/lib/facebook-leads";
import { refreshStaleProfiles } from "@/lib/google-profile";
import { sendDueLeadAlerts } from "@/lib/lead-alerts";
import { appKeys } from "@/lib/mailboxes";
import { sendersFor } from "@/lib/message-services";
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
  // A lead Facebook would not hand over the first time is asked for again, and
  // any lead the owner has not been told about yet is sent to them.
  await retryPending(db(), (url, init) => fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(8000) }), null, 5);
  await sendDueLeadAlerts(db(), (locationId) => sendersFor(db(), locationId), siteBase());
  return Response.json({ handled, sent }, { headers: { "cache-control": "no-store" } });
}
