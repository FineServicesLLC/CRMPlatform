"use server";

import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import type { ActionFormState } from "@/components/action-form";
import * as calendar from "@/lib/calendar";
import { db } from "@/lib/db";
import { dayKey } from "@/lib/format";
import { requireUser } from "@/lib/session";

const text = (form: FormData, key: string) => {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
};

export async function createAppointmentAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  const user = await requireUser();
  let id: string;
  try {
    id = await calendar.createAppointment(
      db(),
      { userId: user.userId, locationId: user.locationId },
      {
        contactId: text(form, "contactId"),
        calendarId: text(form, "calendarId"),
        title: text(form, "title"),
        start: text(form, "start"),
        minutes: text(form, "minutes"),
        address: text(form, "address"),
        notes: text(form, "notes"),
      },
      user.timezone,
    );
  } catch (error) {
    if (error instanceof calendar.CalendarError) return { error: error.message };
    throw error;
  }
  redirect(`/calendars/${id}`);
}

export async function rescheduleAction(_previous: ActionFormState, form: FormData): Promise<ActionFormState> {
  const user = await requireUser();
  try {
    await calendar.rescheduleAppointment(
      db(),
      { userId: user.userId, locationId: user.locationId },
      text(form, "id"),
      { start: text(form, "start"), minutes: text(form, "minutes") },
      user.timezone,
    );
  } catch (error) {
    if (error instanceof calendar.CalendarError) return { error: error.message };
    throw error;
  }
  refresh();
  return {};
}

export async function setStatusAction(form: FormData): Promise<void> {
  const user = await requireUser();
  await calendar.setAppointmentStatus(
    db(),
    { userId: user.userId, locationId: user.locationId },
    text(form, "id"),
    text(form, "status"),
  );
  refresh();
}

export async function deleteAppointmentAction(form: FormData): Promise<void> {
  const user = await requireUser();
  const actor = { userId: user.userId, locationId: user.locationId };
  const found = await calendar.getAppointment(db(), actor, text(form, "id"));
  await calendar.deleteAppointment(db(), actor, text(form, "id"));
  redirect(found ? `/calendars?week=${dayKey(found.start, user.timezone)}` : "/calendars");
}
