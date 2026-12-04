"use server";

import { refresh } from "next/cache";
import { db } from "@/lib/db";
import { FacebookError, removeConnection, retryPending, saveConnection, type Fetcher } from "@/lib/facebook-leads";
import { requireUser } from "@/lib/session";

export type FacebookFormState = { error?: string; saved?: boolean };

const graph: Fetcher = (url, init) => fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(8000) });

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

export async function saveConnectionAction(_previous: FacebookFormState, form: FormData): Promise<FacebookFormState> {
  const user = await requireUser();
  // The stage picker sends "pipeline:stage"; blank means contact only.
  const [pipelineId, stageId] = text(form, "stage").split(":");
  try {
    await saveConnection(
      db(),
      { userId: user.userId, locationId: user.locationId },
      {
        pageId: text(form, "pageId"),
        pageAccessToken: text(form, "pageAccessToken"),
        appSecret: text(form, "appSecret"),
        pipelineId: pipelineId || null,
        stageId: stageId || null,
      },
      graph,
    );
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
  refresh();
}
