import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { APPOINTMENT_STATUSES, getAppointment, STATUS_LABELS } from "@/lib/calendar";
import { formatPhone } from "@/lib/contacts";
import { db } from "@/lib/db";
import { dayKey, formatDateTime, formatTime, toLocalInput } from "@/lib/format";
import { requireUser } from "@/lib/session";
import { deleteAppointmentAction, rescheduleAction, setStatusAction } from "../actions";
import { StatusChip } from "../status-chip";

export const metadata: Metadata = { title: "Appointment" };

export default function AppointmentPage({ params }: PageProps<"/calendars/[id]">) {
  return (
    <>
      <header className="flex items-center gap-3 border-b border-line bg-background px-6 py-3">
        <Link href="/calendars" className="text-sm text-muted hover:text-foreground">
          ‹ Calendars
        </Link>
        <h1 className="text-lg font-semibold">Appointment</h1>
      </header>
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
          <Detail params={params} />
        </Suspense>
      </div>
    </>
  );
}

const inputClass =
  "h-10 min-w-0 rounded-md border border-line bg-background px-3 text-sm text-foreground outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";

async function Detail({ params }: Pick<PageProps<"/calendars/[id]">, "params">) {
  const user = await requireUser();
  const { id } = await params;
  const appointment = await getAppointment(db(), { userId: user.userId, locationId: user.locationId }, id);
  if (!appointment) notFound();
  const minutes = Math.round((appointment.end.getTime() - appointment.start.getTime()) / 60000);

  return (
    <section className="flex max-w-xl flex-col gap-5 rounded-lg border border-line bg-background p-5">
      <div>
        <p className="text-xs font-semibold text-muted">{appointment.calendarName}</p>
        <h2 className="break-words text-xl font-semibold">{appointment.title}</h2>
        <p className="mt-1 text-sm">
          {formatDateTime(appointment.start, user.timezone)} to {formatTime(appointment.end, user.timezone)}
        </p>
        <p className="mt-2">
          <StatusChip status={appointment.status} />
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-md bg-surface p-3 text-sm">
        <div className="min-w-0 flex-1">
          <Link href={`/contacts/${appointment.contactId}`} className="font-semibold text-accent hover:underline">
            {appointment.contactName}
          </Link>
          {appointment.contactPhone ? <p className="text-muted">{formatPhone(appointment.contactPhone)}</p> : null}
        </div>
        {appointment.contactPhone ? (
          <a href={`tel:${appointment.contactPhone}`} className="flex h-9 items-center rounded-md border border-line bg-background px-4 text-sm font-medium">
            Call
          </a>
        ) : null}
      </div>

      {appointment.address ? (
        <p className="text-sm">
          <span className="block text-xs font-semibold text-muted">Address</span>
          <a
            href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(appointment.address)}`}
            target="_blank"
            rel="noreferrer"
            className="break-words text-accent hover:underline"
          >
            {appointment.address}
          </a>
        </p>
      ) : null}
      {appointment.notes ? (
        <p className="whitespace-pre-wrap break-words text-sm">
          <span className="block text-xs font-semibold text-muted">Notes</span>
          {appointment.notes}
        </p>
      ) : null}

      <div>
        <h3 className="mb-2 text-xs font-semibold text-muted">How did it go</h3>
        <div className="flex flex-wrap gap-2">
          {APPOINTMENT_STATUSES.filter((status) => status !== "invalid").map((status) => (
            <form key={status} action={setStatusAction}>
              <input type="hidden" name="id" value={appointment.id} />
              <input type="hidden" name="status" value={status} />
              <button
                type="submit"
                aria-pressed={status === appointment.status}
                className={`h-9 rounded-md border px-3 text-sm font-medium ${
                  status === appointment.status ? "border-accent bg-accent/10 text-accent" : "border-line"
                }`}
              >
                {STATUS_LABELS[status]}
              </button>
            </form>
          ))}
        </div>
      </div>

      <div className="border-t border-line pt-4">
        <h3 className="mb-2 text-xs font-semibold text-muted">Move it to another time</h3>
        <ActionForm action={rescheduleAction} submitLabel="Reschedule" className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="id" value={appointment.id} />
          <input type="hidden" name="minutes" value={minutes} />
          <input
            name="start"
            type="datetime-local"
            aria-label="New date and time"
            defaultValue={toLocalInput(appointment.start, user.timezone)}
            className={inputClass}
          />
        </ActionForm>
      </div>

      <details className="border-t border-line pt-4 text-sm">
        <summary className="cursor-pointer text-muted">Delete this appointment</summary>
        <form action={deleteAppointmentAction} className="mt-3">
          <input type="hidden" name="id" value={appointment.id} />
          <p className="mb-3 text-muted">
            It comes off the calendar for good. To keep a record that it was called off, mark it Cancelled instead.
          </p>
          <button type="submit" className="h-9 rounded-md border border-danger px-3 text-sm font-medium text-danger">
            Delete appointment
          </button>
        </form>
      </details>
      <Link href={`/calendars?week=${dayKey(appointment.start, user.timezone)}`} className="text-sm text-accent hover:underline">
        See that week on the calendar
      </Link>
    </section>
  );
}
