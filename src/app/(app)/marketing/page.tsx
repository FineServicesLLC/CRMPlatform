import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { describeAudience, listCampaigns, STATUS_LABEL, type Campaign } from "@/lib/campaigns";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { channelsOn } from "@/lib/message-services";
import { requireUser } from "@/lib/session";
import { kickCampaigns } from "@/lib/workflow-kick";
import { createCampaignAction } from "./actions";

export const metadata: Metadata = { title: "Marketing" };

export default function MarketingPage() {
  return (
    <>
      <header className="flex flex-wrap items-end gap-x-6 gap-y-2 border-b border-line bg-background px-6 pt-4">
        <h1 className="pb-3 text-lg font-semibold">Marketing</h1>
        <div className="flex gap-5 text-sm">
          <span className="border-b-2 border-accent pb-3 font-medium text-accent">Campaigns</span>
          <span title="Not built yet" className="cursor-default pb-3 text-muted/60">
            Social planner
          </span>
        </div>
      </header>
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading campaigns…</p>}>
          <Campaigns />
        </Suspense>
      </div>
    </>
  );
}

const card = "rounded-lg border border-line bg-background";
const inputClass =
  "h-10 rounded-md border border-line bg-background px-3 text-sm text-foreground outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";

function summary(campaign: Campaign, timezone: string): string {
  const { counts } = campaign;
  if (campaign.status === "draft") return describeAudience(campaign.audience);
  if (campaign.status === "scheduled" && campaign.scheduledAt) {
    return `${counts.pending} people · goes out ${formatDateTime(campaign.scheduledAt, timezone)}`;
  }
  const parts = [`${counts.sent} sent`];
  if (counts.pending) parts.push(`${counts.pending} to go`);
  if (counts.failed) parts.push(`${counts.failed} failed`);
  if (counts.skipped) parts.push(`${counts.skipped} left out`);
  return parts.join(" · ");
}

async function Campaigns() {
  const user = await requireUser();
  const [campaigns, channels] = await Promise.all([listCampaigns(db(), user), channelsOn(db(), user.locationId)]);
  // Opening this page moves along anything still going out.
  if (campaigns.some((campaign) => campaign.status === "scheduled" || campaign.status === "sending")) kickCampaigns();
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <section className={card} aria-label="Campaigns">
        {campaigns.length ? (
          <ul className="divide-y divide-line">
            {campaigns.map((campaign) => (
              <li key={campaign.id}>
                <Link href={`/marketing/${campaign.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 p-4 hover:bg-surface">
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-sm font-semibold">{campaign.name}</span>
                    <span className="block text-xs text-muted">
                      {campaign.channel === "SMS" ? "Text" : "Email"} · {summary(campaign, user.timezone)}
                    </span>
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      campaign.status === "sent" || campaign.status === "sending" ? "bg-accent text-on-accent" : "bg-surface text-muted"
                    }`}
                  >
                    {STATUS_LABEL[campaign.status]}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="p-10 text-center text-sm text-muted">
            No campaigns yet. Write one message, pick who gets it, and send it to all of them at once: a seasonal offer, a
            &quot;we have openings this week&quot; note, or a check-in with past customers.
          </p>
        )}
      </section>
      <section className={`${card} p-5`}>
        <h2 className="mb-4 text-base font-semibold">New campaign</h2>
        {user.role === "admin" ? (
          <ActionForm action={createCampaignAction} submitLabel="Start writing" className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-xs text-muted">
              Name (only you see this)
              <input name="name" placeholder="Spring garage floor offer" autoComplete="off" className={inputClass} />
            </label>
            <label className="flex flex-col gap-1 text-xs text-muted">
              Send it as
              <select name="channel" defaultValue={channels.sms || !channels.email ? "SMS" : "Email"} className={inputClass}>
                <option value="SMS">A text{channels.sms ? "" : " (texting not connected yet)"}</option>
                <option value="Email">An email{channels.email ? "" : " (email not connected yet)"}</option>
              </select>
            </label>
          </ActionForm>
        ) : (
          <p className="text-sm text-muted">Only an admin can make campaigns.</p>
        )}
        {!channels.sms && !channels.email ? (
          <p className="mt-4 rounded-md bg-surface p-3 text-xs text-muted">
            You can write a campaign now. To send it, connect texting or email in{" "}
            <Link href="/settings/integrations" className="text-accent underline">
              Settings &gt; Integrations
            </Link>
            .
          </p>
        ) : null}
      </section>
    </div>
  );
}
