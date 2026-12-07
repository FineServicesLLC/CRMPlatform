"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionFormState } from "@/components/action-form";
import { db } from "@/lib/db";
import * as forms from "@/lib/forms";
import { requireUser } from "@/lib/session";

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

async function actor() {
  const user = await requireUser();
  return { userId: user.userId, locationId: user.locationId };
}

async function attempt(run: () => Promise<void>): Promise<ActionFormState> {
  try {
    await run();
  } catch (error) {
    if (error instanceof forms.FormError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: Date.now() };
}

export async function createFormAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  let id: string;
  try {
    id = await forms.createForm(db(), await actor(), text(form, "name"));
  } catch (error) {
    if (error instanceof forms.FormError) return { error: error.message };
    throw error;
  }
  redirect(`/sites/${id}`);
}

export async function updateFormAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  const result = await attempt(async () =>
    forms.updateForm(db(), await actor(), text(form, "id"), {
      name: text(form, "name"),
      headline: text(form, "headline"),
      intro: text(form, "intro"),
      submitLabel: text(form, "submitLabel"),
      thanks: text(form, "thanks"),
      tag: text(form, "tag"),
      stageId: text(form, "stageId"),
      isActive: text(form, "isActive") === "on",
    }),
  );
  // Keep what was typed on screen: this form shows saved values, not blanks.
  return result.error ? result : {};
}

export async function addQuestionAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  return attempt(async () =>
    forms.addQuestion(db(), await actor(), text(form, "id"), {
      label: text(form, "label"),
      type: text(form, "type"),
      options: text(form, "options"),
      required: text(form, "required") === "on",
    }),
  );
}

export async function removeQuestionAction(form: FormData): Promise<void> {
  await forms.removeQuestion(db(), await actor(), text(form, "id"), text(form, "key"));
  refresh();
}

export async function deleteFormAction(form: FormData): Promise<void> {
  await forms.deleteForm(db(), await actor(), text(form, "id"));
  redirect("/sites");
}
