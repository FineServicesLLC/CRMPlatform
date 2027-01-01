import { after } from "next/server";
import { db } from "./db";
import { siteBase } from "./facebook-connect";
import { sendDueLeadAlerts } from "./lead-alerts";
import { sendersFor } from "./message-services";
import { runDueWorkflows } from "./workflows";

/**
 * Does any workflow steps that are due, once the page or reply has gone out,
 * so nobody waits on it. Best effort: a miss is picked up by the next visit
 * or by the timer that calls /api/workflows/run.
 */
export function kickWorkflows(): void {
  after(async () => {
    try {
      await runDueWorkflows(db());
    } catch (error) {
      console.error("workflow steps failed to run", error);
    }
  });
}

/** Sends the campaign messages that are due, once the reply has gone out. */
export function kickCampaigns(): void {
  after(async () => {
    try {
      const { runDueCampaigns } = await import("./campaigns");
      await runDueCampaigns(db());
    } catch (error) {
      console.error("campaign messages failed to send", error);
    }
  });
}

/** Tells the business about leads that just landed, once the reply has gone out. */
export function kickLeadAlerts(): void {
  after(async () => {
    try {
      await sendDueLeadAlerts(db(), (locationId) => sendersFor(db(), locationId), siteBase());
    } catch (error) {
      console.error("lead alerts failed to send", error);
    }
  });
}
