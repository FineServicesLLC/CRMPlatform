import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import {
  countAudience,
  describeAudience,
  getCampaign,
  listRecipients,
  STATUS_LABEL,
  tagChoices,
  TEXT_HOURS,
} from "@/lib/campaigns";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { channelsOn } from "@/lib/message-services";
import { requireUser } from "@/lib/session";
import { kickCampaigns } from "@/lib/workflow-kick";
import { cancelCampaignAction, deleteCampaignAction, sendCampaignAction, updateCampaignAction } from "../actions";

export const metadata: Metadata = { title: "Campaign" };

export default function CampaignPage({ params }: PageProps<"/marketing/[id]">) {
  return (
    <>
      <header className="flex items-center gap-3 border-b border-line bg-background px-6 py-3">
        <Link href="/marketing" className="text-sm text-muted hover:text-foreground">
          ‹ Marketing
        </Link>
        <h1 className="text-lg font-semibold">Campaign</h1>
      </header>
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
          <Shown params={params} />
        </Suspense>
      </div>
    </>
  );
}

const card = "rounded-lg border border-line bg-background";
const inputClass =
  "h-10 w-full min-w-0 rounded-md border border-line bg-background px-3 text-sm text-foreground outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";
const labelClass = "flex min-w-0 flex-col gap-1 text-xs text-muted";

const RESULT_LABEL = { pending: "Waiting", sent: "Sent", failed: "Failed", skipped: "Left out" } as const;

async function Shown({ params }: Pick<PageProps<"/marketing/[id]">, "params">) {
  const user = await requireUser();
  const { id } = await params;
  const campaign = await getCampaign(db(), user, id);
  if (!campaign) notFound();
  const admin = user.role === "admin";
  const text = campaign.channel === "SMS";
  const draft = campaign.status === "draft";
  const live = campaign.status === "scheduled" || campaign.status === "sending";
  // Looking at a campaign that is going out moves it along.
  if (live) kickCampaigns();

  const [tags, audience, channels, recipients] = await Promise.all([
    draft ? tagChoices(db(), user) : [],
    draft ? countAudience(db(), user, campaign.channel, campaign.audience) : null,
    channelsOn(db(), user.locationId),
    draft ? [] : listRecipients(db(), user, id),
  ]);
  const connected = text ? channels.sms : channels.email;
  const { counts } = campaign;
  const total = counts.pending + counts.sent + counts.failed + counts.skipped;

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
      <div className="flex min-w-0 flex-col gap-4">
        <section className={`${card} p-5`}>
          <div className="mb-4 flex flex-wrap items-center gap-3">
            <h2 className="min-w-0 flex-1 break-words text-base font-semibold">{campaign.name}</h2>
            <span className="rounded-full bg-surface px-2.5 py-0.5 text-[11px] font-semibold text-muted">
              {text ? "Text" : "Email"} · {STATUS_LABEL[campaign.status]}
            </span>
          </div>
          {draft && admin ? (
            <ActionForm action={updateCampaignAction} submitLabel="Save draft" className="flex flex-col gap-3">
              <input type="hidden" name="id" value={campaign.id} />
              <label className={labelClass}>
                Name (only you see this)
                <input name="name" defaultValue={campaign.name} autoComplete="off" className={inputClass} />
              </label>
              {text ? null : (
                <label className={labelClass}>
                  Subject
                  <input name="subject" defaultValue={campaign.subject ?? ""} autoComplete="off" className={inputClass} />
                </label>
              )}
              <label className={labelClass}>
                Message
                <textarea
                  name="body"
                  rows={text ? 5 : 12}
                  maxLength={text ? 1500 : 20000}
                  defaultValue={campaign.body}
                  placeholder={
                    text
                      ? "Hi {{contact.first_name}}, we have two openings for garage floors this month..."
                      : "Hi {{contact.first_name}},\n\n..."
                  }
                  className={`${inputClass} h-auto py-2`}
                />
                <span>
                  Type {"{{contact.first_name}}"} where the person&apos;s first name should go.{" "}
                  {text
                    ? "“Reply STOP to opt out.” is added to the end for you. Keep it short: a long text costs more to send."
                    : "Your business name, address and an unsubscribe link are added to the bottom for you."}
                </span>
              </label>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <label className={labelClass}>
                  Who gets it
                  <select name="audienceKind" defaultValue={campaign.audience.kind} className={inputClass}>
                    <option value="all">All contacts</option>
                    <option value="tag">Only contacts with a tag</option>
                  </select>
                </label>
                <label className={labelClass}>
                  Which tag (when sending to a tag)
                  <select name="tag" defaultValue={campaign.audience.kind === "tag" ? campaign.audience.tag : ""} className={inputClass}>
                    <option value="">Pick a tag</option>
                    {tags.map((tag) => (
                      <option key={tag} value={tag}>
                        {tag}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </ActionForm>
          ) : (
            <div className="flex flex-col gap-3 text-sm">
              {campaign.subject ? (
                <p>
                  <span className="text-xs text-muted">Subject</span>
                  <br />
                  {campaign.subject}
                </p>
              ) : null}
              <p className="whitespace-pre-wrap break-words rounded-md bg-surface p-3">{campaign.body || "No message yet."}</p>
              <p className="text-xs text-muted">Sent to: {describeAudience(campaign.audience)}</p>
            </div>
          )}
        </section>

        {draft ? null : (
          <section className={card} aria-label="Who got it">
            <h2 className="border-b border-line px-4 py-3 text-sm font-semibold">
              Who got it ({counts.sent} of {total} sent)
            </h2>
            {recipients.length ? (
              <ul className="divide-y divide-line text-sm">
                {recipients.map((recipient) => (
                  <li key={recipient.contactId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3">
                    <Link href={`/contacts/${recipient.contactId}`} className="min-w-0 flex-1 break-words font-medium text-accent hover:underline">
                      {recipient.name ?? "Contact"}
                    </Link>
                    <span className={`text-xs ${recipient.status === "failed" ? "text-danger" : "text-muted"}`}>
                      {RESULT_LABEL[recipient.status]}
                      {recipient.status !== "sent" && recipient.result ? `: ${recipient.result.replace(/^Not sent: /, "")}` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="p-6 text-center text-sm text-muted">Nobody on the list.</p>
            )}
          </section>
        )}
      </div>

      <section className={`${card} p-5`} aria-label="Sending">
        <h2 className="mb-3 text-base font-semibold">Sending</h2>
        {draft ? (
          <>
            <p className="text-sm">
              <span className="text-2xl font-semibold">{audience?.reachable ?? 0}</span>{" "}
              {audience?.reachable === 1 ? "person" : "people"} will get this.
            </p>
            {audience && audience.matching > audience.reachable ? (
              <p className="mt-1 text-xs text-muted">
                {audience.matching - audience.reachable} more on the list are left out: they have no{" "}
                {text ? "phone number" : "email address"}, or they asked not to be contacted.
              </p>
            ) : null}
            {!connected ? (
              <p className="mt-3 rounded-md bg-surface p-3 text-xs text-muted">
                {text ? "Texting" : "Email"} is not connected yet, so this cannot go out.{" "}
                <Link href="/settings/integrations" className="text-accent underline">
                  Connect it in Settings
                </Link>
                .
              </p>
            ) : null}
            {admin ? (
              <>
                <p className="mt-3 text-xs text-muted">Save the draft first. Sending uses what was last saved.</p>
                <ActionForm action={sendCampaignAction} submitLabel="Send now" className="mt-3 flex flex-col items-start gap-3">
                  <input type="hidden" name="id" value={campaign.id} />
                </ActionForm>
                <details className="mt-4 border-t border-line pt-4 text-sm">
                  <summary className="cursor-pointer text-muted">Send later instead</summary>
                  <ActionForm action={sendCampaignAction} submitLabel="Schedule" className="mt-3 flex flex-col items-start gap-3">
                    <input type="hidden" name="id" value={campaign.id} />
                    <label className={labelClass}>
                      Day and time
                      <input
                        type="datetime-local"
                        name="when"
                        required
                        className={inputClass}
                      />
                    </label>
                  </ActionForm>
                </details>
                {text ? (
                  <p className="mt-4 text-xs text-muted">
                    Texts only go out between {TEXT_HOURS.from} AM and {TEXT_HOURS.until - 12} PM. Sent outside those hours,
                    they wait until morning.
                  </p>
                ) : null}
              </>
            ) : null}
          </>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-3 text-sm">
              {(["sent", "pending", "failed", "skipped"] as const).map((key) => (
                <div key={key} className="rounded-md bg-surface p-3">
                  <dt className="text-xs text-muted">{key === "pending" ? "Still to go" : RESULT_LABEL[key]}</dt>
                  <dd className="text-xl font-semibold">{counts[key]}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-3 text-xs text-muted">
              {campaign.status === "scheduled" && campaign.scheduledAt
                ? `Goes out ${formatDateTime(campaign.scheduledAt, user.timezone)}.`
                : campaign.status === "sending"
                  ? "Going out now, a batch at a time. Refresh to see it move."
                  : campaign.finishedAt
                    ? `${campaign.status === "cancelled" ? "Stopped" : "Finished"} ${formatDateTime(campaign.finishedAt, user.timezone)}.`
                    : ""}
            </p>
            {live && admin ? (
              <form action={cancelCampaignAction} className="mt-4">
                <input type="hidden" name="id" value={campaign.id} />
                <button type="submit" className="h-9 rounded-md border border-danger px-3 text-sm font-medium text-danger">
                  Stop sending
                </button>
              </form>
            ) : null}
          </>
        )}
        {admin && !live ? (
          <details className="mt-4 border-t border-line pt-4 text-sm">
            <summary className="cursor-pointer text-muted">Delete this campaign</summary>
            <form action={deleteCampaignAction} className="mt-3">
              <input type="hidden" name="id" value={campaign.id} />
              <p className="mb-3 text-muted">The campaign and its list are removed. Messages already sent stay in Conversations.</p>
              <button type="submit" className="h-9 rounded-md border border-danger px-3 text-sm font-medium text-danger">
                Delete campaign
              </button>
            </form>
          </details>
        ) : null}
      </section>
    </div>
  );
}
