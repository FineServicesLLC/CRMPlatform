import type { Metadata } from "next";
import Link from "next/link";
import { after } from "next/server";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { listContactOptions } from "@/lib/contacts";
import { db } from "@/lib/db";
import { formatAgo, formatDateTime } from "@/lib/format";
import { getProfile, refreshWhenViewed } from "@/lib/google-profile";
import { appKeys } from "@/lib/mailboxes";
import { channelsOn } from "@/lib/message-services";
import { getSettings, getStats, listingFrameUrl, listRequests } from "@/lib/reputation";
import { requireUser } from "@/lib/session";
import { sendReviewRequestAction } from "./actions";
import { GoogleProfile } from "./google-profile";
import { ReviewLink, Wording } from "./settings-forms";

export const metadata: Metadata = { title: "Reputation" };

export default function ReputationPage({ searchParams }: PageProps<"/reputation">) {
  return (
    <>
      <header className="border-b border-line bg-background px-6 py-3">
        <h1 className="text-lg font-semibold">Reputation</h1>
      </header>
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
          <Shown searchParams={searchParams} />
        </Suspense>
      </div>
    </>
  );
}

const card = "rounded-lg border border-line bg-background";
const inputClass =
  "h-10 w-full min-w-0 rounded-md border border-line bg-background px-3 text-sm text-foreground outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";
const labelClass = "flex min-w-0 flex-col gap-1 text-xs text-muted";

async function Shown({ searchParams }: Pick<PageProps<"/reputation">, "searchParams">) {
  const user = await requireUser();
  const params = await searchParams;
  const picked = params.contact;
  const [settings, stats, requests, contacts, channels, profile] = await Promise.all([
    getSettings(db(), user),
    getStats(db(), user),
    listRequests(db(), user),
    listContactOptions(db(), user),
    channelsOn(db(), user.locationId),
    getProfile(db(), user.locationId),
  ]);
  // Read Google again in the background when the saved numbers are getting old.
  if (profile?.title) {
    after(() =>
      refreshWhenViewed(db(), user.locationId, appKeys("google"), (url, init) =>
        fetch(url, { ...init, cache: "no-store", signal: AbortSignal.timeout(8000) }),
      ).catch(() => undefined),
    );
  }
  const google = typeof params.google === "string" ? params.google : "";
  const why = typeof params.why === "string" ? params.why.slice(0, 300) : "";
  const notice =
    google === "error"
      ? { kind: "error" as const, text: why || "The connection did not finish." }
      : google === "cancelled"
        ? { kind: "status" as const, text: "Nothing was connected. Press Connect again whenever you are ready." }
        : null;
  const admin = user.role === "admin";
  const ready = Boolean(settings.reviewLink) && (channels.sms || channels.email);
  const rate = stats.sent ? Math.round((stats.clicked / stats.sent) * 100) : 0;

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
      <div className="flex min-w-0 flex-col gap-4">
        <GoogleProfile
          profile={profile}
          admin={admin}
          ready={Boolean(appKeys("google"))}
          notice={notice}
          listing={{ lookup: settings.listing, typed: settings.listingTyped, frameUrl: listingFrameUrl(profile?.title && !settings.listingTyped ? profile.title : settings.listing) }}
        />
        <dl className="grid grid-cols-3 gap-3">
          {[
            ["Requests sent", String(stats.sent)],
            ["Tapped the link", String(stats.clicked)],
            ["Tap rate", stats.sent ? `${rate}%` : "–"],
          ].map(([label, value]) => (
            <div key={label} className={`${card} p-4`}>
              <dt className="text-xs text-muted">{label}</dt>
              <dd className="text-2xl font-semibold">{value}</dd>
            </div>
          ))}
        </dl>

        <section className={`${card} p-5`} aria-label="Ask for a review">
          <h2 className="mb-1 text-base font-semibold">Ask for a review</h2>
          <p className="mb-4 text-xs text-muted">
            Best right after a job you are proud of, while the customer is still looking at it.
          </p>
          {ready ? (
            <ActionForm action={sendReviewRequestAction} submitLabel="Send request" className="grid grid-cols-1 items-end gap-3 md:grid-cols-[minmax(0,1fr)_10rem_auto]">
              <label className={labelClass}>
                Customer
                <select name="contactId" defaultValue={typeof picked === "string" ? picked : ""} className={inputClass}>
                  <option value="">Pick a contact</option>
                  {contacts.map((contact) => (
                    <option key={contact.id} value={contact.id}>
                      {contact.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className={labelClass}>
                Send it by
                <select name="channel" defaultValue={channels.sms ? "SMS" : "Email"} className={inputClass}>
                  {channels.sms ? <option value="SMS">Text</option> : null}
                  {channels.email ? <option value="Email">Email</option> : null}
                </select>
              </label>
            </ActionForm>
          ) : (
            <ul className="flex flex-col gap-2 text-sm text-muted">
              {settings.reviewLink ? null : (
                <li>
                  {admin ? "Save your review link on this page first." : "An admin needs to add the review link first."}
                </li>
              )}
              {channels.sms || channels.email ? null : (
                <li>
                  Connect texting or email in{" "}
                  <Link href="/settings/integrations" className="text-accent underline">
                    Settings &gt; Integrations
                  </Link>
                  .
                </li>
              )}
            </ul>
          )}
          <p className="mt-4 text-xs text-muted">
            To ask every customer without thinking about it, add an &quot;Ask for a review&quot; step to a workflow in{" "}
            <Link href="/automation" className="text-accent underline">
              Automation
            </Link>
            .
          </p>
        </section>

        <section className={card} aria-label="Requests">
          <h2 className="border-b border-line px-4 py-3 text-sm font-semibold">Requests</h2>
          {requests.length ? (
            <ul className="divide-y divide-line text-sm">
              {requests.map((request) => (
                <li key={request.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
                  <Link href={`/contacts/${request.contactId}`} className="min-w-[9rem] flex-1 break-words font-medium text-accent hover:underline">
                    {request.contactName ?? "Contact"}
                  </Link>
                  <span className="text-xs text-muted" title={formatDateTime(request.dateAdded, user.timezone)}>
                    {request.channel === "SMS" ? "Text" : "Email"}
                    {request.source === "workflow" ? " from a workflow" : ""} · {formatAgo(request.dateAdded)}
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      request.status === "failed" ? "bg-surface text-danger" : request.clickedAt ? "bg-accent text-on-accent" : "bg-surface text-muted"
                    }`}
                    title={request.result ?? undefined}
                  >
                    {request.status === "failed" ? "Not sent" : request.clickedAt ? "Tapped" : "Sent"}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="p-6 text-center text-sm text-muted">No requests sent yet.</p>
          )}
        </section>
      </div>

      <aside className="flex min-w-0 flex-col gap-4">
        <section className={`${card} p-5`} aria-label="Review link">
          <h2 className="mb-1 text-base font-semibold">Review link</h2>
          <p className="mb-4 text-xs text-muted">Where a request sends your customer to leave the review.</p>
          <ReviewLink key={settings.reviewLink ?? ""} link={settings.reviewLink} admin={admin} />
        </section>
        {admin ? (
          <details className={`${card} group p-5`} aria-label="Wording">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-base font-semibold [&::-webkit-details-marker]:hidden">
              What the request says
              <span className="text-xs font-medium text-accent group-open:hidden">Edit</span>
              <span className="hidden text-xs font-medium text-muted group-open:inline">Close</span>
            </summary>
            <p className="mt-1 text-xs text-muted">The text and email your customer gets. It already works as written.</p>
            <div className="mt-4">
              <Wording smsBody={settings.smsBody} emailSubject={settings.emailSubject} emailBody={settings.emailBody} />
            </div>
          </details>
        ) : null}
      </aside>
    </div>
  );
}
