"use server";

import { refresh } from "next/cache";
import type { ActionFormState } from "@/components/action-form";
import { ContactError } from "@/lib/contacts";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { createTask } from "@/lib/tasks";

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

export async function createTaskAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  const user = await requireUser();
  try {
    await createTask(
      db(),
      { userId: user.userId, locationId: user.locationId },
      {
        title: text(form, "title"),
        body: text(form, "body"),
        dueDate: text(form, "dueDate"),
        contactId: text(form, "contactId"),
      },
      user.timezone,
    );
  } catch (error) {
    if (error instanceof ContactError) return { error: error.message };
    throw error;
  }
  refresh();
  return { saved: Date.now() };
}
