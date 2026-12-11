"use server";

import { refresh } from "next/cache";
import { createField, deleteField, FieldError, renameField } from "@/lib/custom-fields";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";

export type FieldFormState = { error?: string; saved?: boolean };

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

export async function createFieldAction(_previous: FieldFormState, form: FormData): Promise<FieldFormState> {
  const user = await requireUser();
  try {
    await createField(
      db(),
      { userId: user.userId, locationId: user.locationId },
      {
        name: text(form, "name"),
        type: text(form, "type"),
        object: text(form, "object"),
        folderName: text(form, "folderName"),
        options: text(form, "options").split("\n"),
        placeholder: text(form, "placeholder"),
      },
    );
  } catch (error) {
    if (error instanceof FieldError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: true };
}

export async function deleteFieldAction(form: FormData): Promise<void> {
  const user = await requireUser();
  await deleteField(db(), { userId: user.userId, locationId: user.locationId }, text(form, "fieldId"));
  refresh();
}

export async function renameFieldAction(_previous: FieldFormState, form: FormData): Promise<FieldFormState> {
  const user = await requireUser();
  try {
    await renameField(db(), { userId: user.userId, locationId: user.locationId }, text(form, "fieldId"), text(form, "name"));
  } catch (error) {
    if (error instanceof FieldError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: true };
}
