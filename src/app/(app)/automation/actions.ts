"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionFormState } from "@/components/action-form";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import * as workflows from "@/lib/workflows";

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

const CONFIG_KEYS = ["tag", "stage_id", "status", "amount", "unit", "title", "due_days", "body", "subject", "provider", "deliver", "instruction", "channel"];
const readConfig = (form: FormData): workflows.Config =>
  Object.fromEntries(CONFIG_KEYS.filter((key) => text(form, key).trim() !== "").map((key) => [key, text(form, key)]));

async function actor() {
  const user = await requireUser();
  return { userId: user.userId, locationId: user.locationId };
}

async function attempt(run: () => Promise<void>): Promise<ActionFormState> {
  try {
    await run();
  } catch (error) {
    if (error instanceof workflows.WorkflowError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: Date.now() };
}

export async function createWorkflowAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  let id: string;
  try {
    id = await workflows.createWorkflow(db(), await actor(), {
      name: text(form, "name"),
      trigger: text(form, "trigger"),
      triggerConfig: readConfig(form),
    });
  } catch (error) {
    if (error instanceof workflows.WorkflowError) return { error: error.message };
    throw error;
  }
  redirect(`/automation/${id}`);
}

export async function createFromRecipeAction(form: FormData): Promise<void> {
  const id = await workflows.createFromRecipe(db(), await actor(), text(form, "recipe"));
  redirect(`/automation/${id}`);
}

export async function updateWorkflowAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  return attempt(async () =>
    workflows.updateWorkflow(db(), await actor(), text(form, "id"), {
      name: text(form, "name"),
      trigger: text(form, "trigger"),
      triggerConfig: readConfig(form),
      allowReentry: text(form, "allowReentry") === "on",
    }),
  );
}

export async function addStepAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  return attempt(async () =>
    workflows.addStep(db(), await actor(), text(form, "id"), text(form, "action"), readConfig(form)),
  );
}

export async function setPublishedAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  const result = await attempt(async () =>
    workflows.setPublished(db(), await actor(), text(form, "id"), text(form, "published") === "true"),
  );
  return result.error ? result : {};
}

export async function moveStepAction(form: FormData): Promise<void> {
  await workflows.moveStep(db(), await actor(), text(form, "stepId"), text(form, "direction") === "up" ? "up" : "down");
  refresh();
}

export async function removeStepAction(form: FormData): Promise<void> {
  await workflows.removeStep(db(), await actor(), text(form, "stepId"));
  refresh();
}

export async function stopRunAction(form: FormData): Promise<void> {
  await workflows.stopRun(db(), await actor(), text(form, "runId"));
  refresh();
}

export async function deleteWorkflowAction(form: FormData): Promise<void> {
  await workflows.deleteWorkflow(db(), await actor(), text(form, "id"));
  redirect("/automation");
}
