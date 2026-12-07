"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import * as contacts from "@/lib/contacts";
import { FieldError, setContactValues } from "@/lib/custom-fields";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";

export type ContactFormState = { error?: string; saved?: boolean; values?: contacts.ContactInput };
export type SmallFormState = { error?: string; saved?: boolean };

const FIELDS = [
  "firstName",
  "lastName",
  "email",
  "phone",
  "companyName",
  "type",
  "source",
  "address1",
  "city",
  "state",
  "postalCode",
  "country",
  "website",
  "timezone",
  "dateOfBirth",
] as const satisfies readonly (keyof contacts.ContactInput)[];

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

const readContact = (form: FormData): contacts.ContactInput =>
  Object.fromEntries(FIELDS.map((field) => [field, text(form, field)]));

async function actor(): Promise<contacts.Actor> {
  const user = await requireUser();
  return { userId: user.userId, locationId: user.locationId };
}

/** Runs a change and turns a "you typed something wrong" into a message. */
async function attempt(run: () => Promise<void>): Promise<SmallFormState> {
  try {
    await run();
  } catch (error) {
    if (error instanceof contacts.ContactError || error instanceof FieldError) return { error: error.message };
    throw error;
  }
  refresh();
  return {};
}

export async function createContactAction(_previous: ContactFormState, form: FormData): Promise<ContactFormState> {
  const values = readContact(form);
  let id: string;
  try {
    id = await contacts.createContact(db(), await actor(), values);
  } catch (error) {
    if (error instanceof contacts.ContactError) return { error: error.message, values };
    throw error;
  }
  redirect(`/contacts/${id}`);
}

export async function updateContactAction(_previous: ContactFormState, form: FormData): Promise<ContactFormState> {
  const values = readContact(form);
  const result = await attempt(async () => contacts.updateContact(db(), await actor(), text(form, "id"), values));
  return result.error ? { error: result.error, values } : { saved: true };
}

export async function deleteContactAction(form: FormData): Promise<void> {
  await contacts.deleteContact(db(), await actor(), text(form, "id"));
  redirect("/contacts");
}

export async function setDndAction(form: FormData): Promise<void> {
  await contacts.setDnd(db(), await actor(), text(form, "id"), text(form, "dnd") === "on");
  refresh();
}

export async function addTagAction(_previous: SmallFormState, form: FormData): Promise<SmallFormState> {
  return attempt(async () => contacts.addTag(db(), await actor(), text(form, "id"), text(form, "tag")));
}

export async function removeTagAction(form: FormData): Promise<void> {
  await contacts.removeTag(db(), await actor(), text(form, "id"), text(form, "tag"));
  refresh();
}

export async function addNoteAction(_previous: SmallFormState, form: FormData): Promise<SmallFormState> {
  return attempt(async () => contacts.addNote(db(), await actor(), text(form, "id"), text(form, "body")));
}

export async function deleteNoteAction(form: FormData): Promise<void> {
  await contacts.deleteNote(db(), await actor(), text(form, "noteId"));
  refresh();
}

export async function addTaskAction(_previous: SmallFormState, form: FormData): Promise<SmallFormState> {
  return attempt(async () => {
    const user = await requireUser();
    await contacts.addTask(
      db(),
      { userId: user.userId, locationId: user.locationId },
      text(form, "id"),
      { title: text(form, "title"), body: text(form, "body"), dueDate: text(form, "dueDate") },
      user.timezone,
    );
  });
}

export async function setTaskCompletedAction(form: FormData): Promise<void> {
  await contacts.setTaskCompleted(db(), await actor(), text(form, "taskId"), text(form, "completed") === "true");
  refresh();
}

export async function deleteTaskAction(form: FormData): Promise<void> {
  await contacts.deleteTask(db(), await actor(), text(form, "taskId"));
  refresh();
}

/** Saves the custom fields shown on a contact. Inputs are named field:<id>. */
export async function saveCustomFieldsAction(_previous: SmallFormState, form: FormData): Promise<SmallFormState> {
  const raw: Record<string, string[]> = {};
  // A hidden "shown" input per field means unticked checkboxes still clear.
  for (const id of form.getAll("shown")) if (typeof id === "string") raw[id] = [];
  for (const [name, value] of form.entries()) {
    if (name.startsWith("field:") && typeof value === "string") (raw[name.slice(6)] ??= []).push(value);
  }
  const result = await attempt(async () => setContactValues(db(), await actor(), text(form, "id"), raw));
  return result.error ? result : { saved: true };
}
