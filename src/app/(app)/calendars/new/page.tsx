import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { listCalendars } from "@/lib/calendar";
import { db } from "@/lib/db";
import { addDays, dayKey, zonedToUtc } from "@/lib/format";
import { requireUser } from "@/lib/session";
import { contactChoices } from "@/lib/tasks";
import { createAppointmentAction } from "../actions";

export const metadata: Metadata = { title: "New appointment" };

export default function NewAppointmentPage({ searchParams }: PageProps<"/calendars/new">) {
  return (
    <>
      <header className="flex items-center gap-3 border-b border-line bg-background px-6 py-3">
        <Link href="/calendars" className="text-sm text-muted hover:text-foreground">
          ‹ Calendars
        </Link>
        <h1 className="text-lg font-semibold">New appointment</h1>
      </header>
      <div className="flex-1 bg-surface p-4 md:p-6">
        <section className="max-w-xl rounded-lg border border-line bg-background p-5">
          <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
            <Form searchParams={searchParams} />
          </Suspense>
        </section>
      </div>
    </>
  );
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
const inputClass =
  "h-10 w-full min-w-0 rounded-md border border-line bg-background px-3 text-sm text-foreground outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";
const labelClass = "flex flex-col gap-1 text-xs text-muted";
const LENGTHS = [30, 60, 90, 120, 180, 240];

async function Form({ searchParams }: Pick<PageProps<"/calendars/new">, "searchParams">) {
  const user = await requireUser();
  const params = await searchParams;
  const actor = { userId: user.userId, locationId: user.locationId };
  const [calendars, choices] = await Promise.all([listCalendars(db(), actor), contactChoices(db(), actor)]);
  const asked = first(params.day);
  // With no day picked, offer tomorrow morning.
  const day = zonedToUtc(asked, user.timezone) ? asked.slice(0, 10) : addDays(dayKey(new Date(), user.timezone), 1);

  if (!choices.length) {
    return (
      <p className="text-sm text-muted">
        Add a contact first, then book their appointment.{" "}
        <Link href="/contacts/new" className="font-medium text-accent">
          Add a contact
        </Link>
      </p>
    );
  }

  return (
    <ActionForm action={createAppointmentAction} submitLabel="Book appointment" className="flex flex-col gap-4">
      <label className={labelClass}>
        Who is it with
        <select name="contactId" defaultValue={first(params.contact)} className={inputClass}>
          <option value="">Pick a contact</option>
          {choices.map((choice) => (
            <option key={choice.id} value={choice.id}>
              {choice.label}
            </option>
          ))}
        </select>
      </label>
      {calendars.length > 1 ? (
        <label className={labelClass}>
          Calendar
          <select name="calendarId" defaultValue={calendars[0].id} className={inputClass}>
            {calendars.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.name}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className={labelClass}>
          Date and time
          <input name="start" type="datetime-local" defaultValue={`${day}T09:00`} className={inputClass} />
        </label>
        <label className={labelClass}>
          How long
          <select name="minutes" defaultValue={calendars[0]?.slotMinutes ?? 60} className={inputClass}>
            {LENGTHS.map((minutes) => (
              <option key={minutes} value={minutes}>
                {minutes < 60 ? `${minutes} minutes` : `${minutes / 60} ${minutes === 60 ? "hour" : "hours"}`}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label className={labelClass}>
        What it is for (optional)
        <input name="title" placeholder="Garage floor estimate" autoComplete="off" className={inputClass} />
      </label>
      <label className={labelClass}>
        Address (optional)
        <input name="address" placeholder="Where to meet" autoComplete="off" className={inputClass} />
      </label>
      <label className={labelClass}>
        Notes (optional)
        <textarea name="notes" rows={3} className={`${inputClass} h-auto py-2`} />
      </label>
    </ActionForm>
  );
}
