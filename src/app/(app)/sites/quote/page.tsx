import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { listCalendars } from "@/lib/calendar";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { FOLLOW_UP, getQuotePage, listQuoteRequests } from "@/lib/quotes";
import { requireUser } from "@/lib/session";
import { stageChoices } from "@/lib/workflows";
import { CopyLink } from "../copy-link";
import { SitesTabs } from "../sites-tabs";
import { createFollowUpAction, saveQuotePageAction } from "./actions";

export const metadata: Metadata = { title: "Instant quote" };

export default function QuoteSettingsPage() {
  return (
    <>
      <SitesTabs current="quote" />
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
          <Editor />
        </Suspense>
      </div>
    </>
  );
}

const card = "rounded-lg border border-line bg-background";
const inputClass =
  "h-10 w-full min-w-0 rounded-md border border-line bg-background px-3 text-sm text-foreground outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";
const labelClass = "flex min-w-0 flex-col gap-1 text-xs text-muted";
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const clock = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
const money = (value: number) => `$${value.toLocaleString("en-US")}`;

async function Editor() {
  const user = await requireUser();
  const actor = { userId: user.userId, locationId: user.locationId };
  const page = await getQuotePage(db(), actor);
  if (!page) {
    return <p className={`${card} p-6 text-sm text-muted`}>An admin needs to set up the instant quote page first.</p>;
  }
  const [stages, calendars, requests] = await Promise.all([
    stageChoices(db(), actor),
    listCalendars(db(), actor),
    listQuoteRequests(db(), actor),
  ]);
  const admin = user.role === "admin";
  const rows = [...page.packages, ...Array.from({ length: Math.max(0, 5 - page.packages.length) }, () => null)];

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_26rem]">
      <div className="flex min-w-0 flex-col gap-4">
        <section className={`${card} p-4`}>
          <h2 className="text-base font-semibold">Instant quote page</h2>
          <p className="mb-2 text-sm text-muted">
            {page.isActive
              ? "On. A lead picks their room and size, sees every price, and books their own visit. Nobody has to call anyone."
              : "Off: the link shows nothing until you switch it on in the settings."}
          </p>
          <CopyLink path={`/q/${page.slug}`} />
          <p className="mt-3 text-xs text-muted">
            Put this link on your Facebook lead form&apos;s thank-you screen (the &quot;View website&quot; button), on your website, and in
            your Google profile.
          </p>
        </section>

        <section className={`${card} p-4`}>
          <h2 className="text-base font-semibold">Send every ad lead their price</h2>
          <p className="mt-1 text-sm text-muted">
            Makes a workflow that texts and emails each new Facebook lead their own link the moment they come in. They see their prices
            without typing their details again. It starts as a draft: turn it on once texting is connected.
          </p>
          <blockquote className="mt-3 rounded-md bg-surface p-3 text-sm">{FOLLOW_UP.text.replace("{{contact.first_name}}", "Sam").replace("{{quote_link}}", "(their link)")}</blockquote>
          {admin ? (
            <form action={createFollowUpAction} className="mt-3">
              <button type="submit" className="h-9 rounded-md bg-accent px-4 text-sm font-medium text-on-accent">
                Set up the follow-up
              </button>
            </form>
          ) : null}
        </section>

        <section className={card} aria-label="Bookings">
          <h2 className="border-b border-line px-4 py-3 text-sm font-semibold">Bookings from the page</h2>
          {requests.length ? (
            <ul className="divide-y divide-line">
              {requests.map((request) => (
                <li key={request.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 p-4 text-sm">
                  {request.contactId ? (
                    <Link href={`/contacts/${request.contactId}`} className="font-medium text-accent hover:underline">
                      {request.contactName ?? "Contact"}
                    </Link>
                  ) : (
                    <span className="font-medium">Contact removed</span>
                  )}
                  <span>
                    {request.packageName}, {request.room.toLowerCase()}, {request.squareFeet.toLocaleString("en-US")} sq ft:{" "}
                    {money(request.low)} to {money(request.high)}
                  </span>
                  <span className="text-xs text-muted">
                    {request.visitAt ? `Visit ${formatDateTime(request.visitAt, user.timezone)}` : "Visit removed"} · booked{" "}
                    {formatDateTime(request.dateAdded, user.timezone)}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="p-6 text-center text-sm text-muted">No bookings yet.</p>
          )}
        </section>
      </div>

      {admin ? (
        <section className={`${card} p-5`} aria-label="Settings">
          <h2 className="mb-4 text-base font-semibold">Settings</h2>
          <ActionForm action={saveQuotePageAction} submitLabel="Save" className="flex flex-col gap-3">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" name="isActive" defaultChecked={page.isActive} /> Page is on
            </label>
            <label className={labelClass}>
              Headline
              <input name="headline" defaultValue={page.headline} autoComplete="off" className={inputClass} />
            </label>
            <label className={labelClass}>
              Short line under the headline
              <textarea name="intro" rows={2} defaultValue={page.intro ?? ""} className={`${inputClass} h-auto py-2`} />
            </label>

            <fieldset className="flex flex-col gap-3 border-t border-line pt-3">
              <legend className="pt-3 text-sm font-semibold">Packages and price per sq ft</legend>
              {rows.map((pack, index) => (
                <div key={index} className="grid grid-cols-[minmax(0,1fr)_4.5rem_4.5rem] gap-2">
                  <label className={labelClass}>
                    Name
                    <input name={`name${index}`} defaultValue={pack?.name ?? ""} autoComplete="off" className={inputClass} />
                  </label>
                  <label className={labelClass}>
                    Low $
                    <input name={`low${index}`} defaultValue={pack?.low ?? ""} inputMode="decimal" className={inputClass} />
                  </label>
                  <label className={labelClass}>
                    High $
                    <input name={`high${index}`} defaultValue={pack?.high ?? ""} inputMode="decimal" className={inputClass} />
                  </label>
                  <label className={`${labelClass} col-span-3`}>
                    One line about it
                    <input name={`blurb${index}`} defaultValue={pack?.blurb ?? ""} autoComplete="off" className={inputClass} />
                  </label>
                </div>
              ))}
              <label className={labelClass}>
                Minimum job in dollars (0 for none)
                <input name="minimumJob" defaultValue={page.minimumJob} inputMode="numeric" className={inputClass} />
              </label>
            </fieldset>

            <fieldset className="flex flex-col gap-3 border-t border-line pt-3">
              <legend className="pt-3 text-sm font-semibold">Visits they can book</legend>
              <label className={labelClass}>
                What the visit is called
                <input name="visitName" defaultValue={page.visitName} autoComplete="off" className={inputClass} />
              </label>
              <label className={labelClass}>
                Calendar
                <select name="calendarId" defaultValue={page.calendarId ?? ""} className={inputClass}>
                  <option value="">First calendar</option>
                  {calendars.map((calendar) => (
                    <option key={calendar.id} value={calendar.id}>
                      {calendar.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="flex flex-wrap gap-3 text-sm">
                {DAYS.map((day, index) => (
                  <label key={day} className="flex items-center gap-1">
                    <input type="checkbox" name="visitDays" value={index} defaultChecked={page.visitDays.includes(index)} /> {day}
                  </label>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className={labelClass}>
                  Earliest start
                  <input type="time" name="firstStart" defaultValue={clock(page.firstStart)} className={inputClass} />
                </label>
                <label className={labelClass}>
                  Latest start
                  <input type="time" name="lastStart" defaultValue={clock(page.lastStart)} className={inputClass} />
                </label>
                <label className={labelClass}>
                  Visit length (minutes)
                  <input name="visitMinutes" defaultValue={page.visitMinutes} inputMode="numeric" className={inputClass} />
                </label>
                <label className={labelClass}>
                  Notice needed (hours)
                  <input name="noticeHours" defaultValue={page.noticeHours} inputMode="numeric" className={inputClass} />
                </label>
                <label className={labelClass}>
                  Days ahead they can book
                  <input name="daysAhead" defaultValue={page.daysAhead} inputMode="numeric" className={inputClass} />
                </label>
              </div>
              <p className="text-xs text-muted">Times already on any of your calendars are never offered.</p>
            </fieldset>

            <fieldset className="flex flex-col gap-3 border-t border-line pt-3">
              <legend className="pt-3 text-sm font-semibold">Wording and follow-through</legend>
              <label className={labelClass}>
                What they agree to before booking (leave empty for no checkbox)
                <textarea name="terms" rows={3} defaultValue={page.terms ?? ""} className={`${inputClass} h-auto py-2`} />
              </label>
              <label className={labelClass}>
                What they see once booked (optional)
                <textarea name="thanks" rows={2} defaultValue={page.thanks ?? ""} className={`${inputClass} h-auto py-2`} />
              </label>
              <label className={labelClass}>
                Tag to add to the contact (optional)
                <input name="tag" defaultValue={page.tag ?? ""} autoComplete="off" className={inputClass} />
              </label>
              <label className={labelClass}>
                New leads get an opportunity in
                <select name="stageId" defaultValue={page.stageId ?? ""} className={inputClass}>
                  <option value="">Do not open one</option>
                  {stages.map((stage) => (
                    <option key={stage.id} value={stage.id}>
                      {stage.label}
                    </option>
                  ))}
                </select>
              </label>
            </fieldset>
          </ActionForm>
        </section>
      ) : null}
    </div>
  );
}
