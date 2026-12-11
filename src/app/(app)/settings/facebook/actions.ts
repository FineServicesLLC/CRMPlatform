"use server";

import { refresh } from "next/cache";
import { db } from "@/lib/db";
import { choosePage, saveApp, setLeadStage } from "@/lib/facebook-connect";
import { FacebookError, refreshAnswers, removeConnection, retryPending, saveFormChoices, type Fetcher } from "@/lib/facebook-leads";
import { requireUser } from "@/lib/session";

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
  refresh();
}

/** A lead form's choices, typed in because Meta would not share the form. Fixes the leads already in. */
export async function saveFormChoicesAction(_previous: FacebookFormState, form: FormData): Promise<FacebookFormState> {
  return attempt(async (actor) => {
    const questions: { key: string; label: string; choices: string[] }[] = [];
    for (let index = 0; index < 50 && form.has(`q${index}_key`); index++) {
      questions.push({
        key: text(form, `q${index}_key`),
        label: text(form, `q${index}_label`),
        choices: text(form, `q${index}_choices`).split("\n"),
      });
    }
    await saveFormChoices(db(), actor, text(form, "formId"), questions);
    await refreshAnswers(db(), graph, actor.locationId, true);
  });
}
