"use server";

import { refresh } from "next/cache";
import { db } from "@/lib/db";
import { choosePage, saveApp, setLeadStage, siteBase } from "@/lib/facebook-connect";
import { FacebookError, refreshAnswers, removeConnection, retryPending, type Fetcher } from "@/lib/facebook-leads";
import { saveLeadAlerts, sendTestAlert } from "@/lib/lead-alerts";
import { sendersFor } from "@/lib/message-services";
import { requireUser } from "@/lib/session";
import { kickLeadAlerts } from "@/lib/workflow-kick";

export type FacebookFormState = { error?: string; saved?: boolean };

const graph: Fetcher = (url, init) => fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(8000) });

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

/** Runs a change and turns "something was wrong" into a message beside the form. */
async function attempt(run: (actor: { userId: string; locationId: string }) => Promise<void>): Promise<FacebookFormState> {
  const user = await requireUser();
  try {
    await run({ userId: user.userId, locationId: user.locationId });
  } catch (error) {
    if (error instanceof FacebookError) return { error: error.message };
    if (error instanceof Error && /timeout|aborted|fetch failed/i.test(error.message)) {
      return { error: "Facebook did not answer in time. Try again in a minute." };
    }
    throw error;
  }
  refresh();
  return { saved: true };
}

export async function saveAppAction(_previous: FacebookFormState, form: FormData): Promise<FacebookFormState> {
  return attempt((actor) =>
    saveApp(db(), actor, { appId: text(form, "appId"), appSecret: text(form, "appSecret"), configId: text(form, "configId") }),
  );
}

export async function choosePageAction(_previous: FacebookFormState, form: FormData): Promise<FacebookFormState> {
  return attempt(async (actor) => {
    await choosePage(db(), actor, text(form, "pageId"), graph);
  });
}

export async function setLeadStageAction(_previous: FacebookFormState, form: FormData): Promise<FacebookFormState> {
  // The stage picker sends "pipeline:stage"; blank means contact only.
  const [pipelineId, stageId] = text(form, "stage").split(":");
  return attempt((actor) => setLeadStage(db(), actor, pipelineId || null, stageId || null));
}

export async function removeConnectionAction(): Promise<void> {
  const user = await requireUser();
  if (user.role !== "admin") return;
  await removeConnection(db(), { userId: user.userId, locationId: user.locationId });
  refresh();
}

export async function retryLeadsAction(): Promise<void> {
  const user = await requireUser();
  if (user.role !== "admin") return;
  await retryPending(db(), graph, user.locationId);
  await refreshAnswers(db(), graph, user.locationId, true);
  kickLeadAlerts();
  refresh();
}

/** Saves where new-lead alerts go; the second button also sends a test there. */
export async function leadAlertsAction(_previous: FacebookFormState, form: FormData): Promise<FacebookFormState> {
  return attempt(async (actor) => {
    await saveLeadAlerts(db(), actor, { phone: text(form, "alertPhone"), email: text(form, "alertEmail") });
    if (text(form, "test")) await sendTestAlert(db(), actor, (locationId) => sendersFor(db(), locationId), siteBase());
  });
}
