import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { db } from "@/lib/db";
import { getApp, redirectUri, siteBase } from "@/lib/facebook-connect";
import { getConnection, listLeads, verifyToken } from "@/lib/facebook-leads";
import { formatDateTime } from "@/lib/format";
import { formatPhone } from "@/lib/contacts";
import { getLeadAlerts } from "@/lib/lead-alerts";
import { getPushStatus } from "@/lib/push-devices";
import { listPipelines } from "@/lib/opportunities";
import { requireUser } from "@/lib/session";
import { PhoneAlerts } from "@/components/lead-push";
import { SettingsHeader } from "../settings-header";
import { removeConnectionAction, retryLeadsAction } from "./actions";
import { AlertsForm, AppForm, PagePicker, StageForm } from "./forms";

export const metadata: Metadata = { title: "Facebook leads" };

const STATUS: Record<string, string> = { imported: "Added", received: "Waiting", failed: "Needs a retry" };

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";

export default function FacebookPage({ searchParams }: PageProps<"/settings/facebook">) {
  return (
    <>
      <SettingsHeader active="Facebook leads" />
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
          <Facebook searchParams={searchParams} />
        </Suspense>
      </div>
    </>
  );
}

async function Facebook({ searchParams }: Pick<PageProps<"/settings/facebook">, "searchParams">) {
  const user = await requireUser();
  if (user.role !== "admin") return <p className="text-sm text-muted">Only an admin can connect Facebook.</p>;
  const actor = { userId: user.userId, locationId: user.locationId };
  const params = await searchParams;
  const outcome = first(params.fb);
  const [app, connection, pipelines, leads, alerts, push] = await Promise.all([
    getApp(db(), actor),
    getConnection(db(), actor),
    listPipelines(db(), actor),
    listLeads(db(), actor),
    getLeadAlerts(db(), actor),
    getPushStatus(db(), actor),
  ]);
  const stages = pipelines.flatMap((pipeline) =>
    pipeline.stages.map((stage) => ({ value: `${pipeline.id}:${stage.id}`, label: `${pipeline.name}: ${stage.name}` })),
  );
  const base = siteBase();
  const connectButton = "flex h-10 w-fit items-center rounded-md bg-accent px-4 text-sm font-semibold text-on-accent";
  const waiting = leads.some((lead) => lead.status !== "imported" || lead.answersProblem);

  return (
    <div className="grid max-w-5xl items-start gap-4 xl:grid-cols-2">
      <section className="rounded-lg border border-line bg-background p-5">
        <h2 className="text-base font-semibold">Facebook lead forms</h2>
        <p className="mb-5 mt-1 text-sm text-muted">
          When someone fills in a lead form on one of your Facebook or Instagram ads, they are added to Contacts within seconds, with the
          ad they came from and their answers.
        </p>
        {outcome === "error" ? (
          <p role="alert" className="mb-5 rounded-md border border-danger/40 p-3 text-sm text-danger">
            {first(params.why).slice(0, 400) || "Facebook could not be connected."}
          </p>
        ) : null}
        {outcome === "cancelled" ? (
          <p role="status" className="mb-5 rounded-md border border-line bg-surface p-3 text-sm">
            Nothing was connected, because the Facebook window was closed or declined.
          </p>
        ) : null}

        {connection ? (
          <>
            <p className="mb-5 rounded-md border border-line bg-surface p-3 text-sm">
              Connected to <strong>{connection.pageName ?? connection.pageId}</strong>. New leads arrive here on their own.
            </p>
            <StageForm
              stage={connection.pipelineId && connection.stageId ? `${connection.pipelineId}:${connection.stageId}` : ""}
              stages={stages}
            />
          </>
        ) : null}

        {app && app.pendingPages.length > 0 ? (
          <div className={connection ? "mt-5 border-t border-line pt-4" : ""}>
            <PagePicker pages={app.pendingPages} />
          </div>
        ) : null}

        {app && !connection && app.pendingPages.length === 0 ? (
          // A plain link on purpose: this leaves the site for Facebook.
          <a href="/api/facebook/oauth/start" className={connectButton}>
            Connect with Facebook
          </a>
        ) : null}

        {!app ? <p className="text-sm text-muted">Facebook is not switched on for this site yet.</p> : null}

        {connection ? (
          <div className="mt-5 flex flex-wrap items-center gap-4 border-t border-line pt-4">
            <a href="/api/facebook/oauth/start" className="text-sm text-muted hover:text-foreground">
              Connect again
            </a>
            <form action={removeConnectionAction}>
              <button type="submit" className="text-sm text-muted hover:text-danger">
                Disconnect Facebook
              </button>
            </form>
          </div>
        ) : null}
      </section>

      <div className="flex flex-col gap-4">
        <section className="rounded-lg border border-line bg-background p-5">
          <h2 className="text-base font-semibold">Alert me about new leads</h2>
          <p className="mb-4 mt-1 text-sm text-muted">
            Sent to you the moment a Facebook lead lands, with their name, number and answers. Customers never get these.
          </p>
          <div className="mb-5 border-b border-line pb-5">
            <PhoneAlerts userId={user.userId} phones={push.phones} />
            {push.lastError ? (
              <p role="alert" className="mt-3 text-sm text-danger">
                Last iPhone alert had a problem: {push.lastError}
              </p>
            ) : null}
            {push.lastSentAt ? <p className="mt-3 text-xs text-muted">Last iPhone alert sent {formatDateTime(push.lastSentAt, user.timezone)}</p> : null}
          </div>
          <AlertsForm phone={formatPhone(alerts?.phone ?? null)} email={alerts?.email ?? ""} />
          {alerts?.lastError ? (
            <p role="alert" className="mt-3 text-sm text-danger">
              Last alert had a problem. {alerts.lastError}
            </p>
          ) : null}
          {alerts?.lastSentAt ? <p className="mt-3 text-xs text-muted">Last text or email sent {formatDateTime(alerts.lastSentAt, user.timezone)}</p> : null}
        </section>

        {app?.platform ? null : (
          <details className="rounded-lg border border-line bg-background p-5" open={!app}>
            <summary className="cursor-pointer text-sm font-semibold">Site owner setup (one time, not for customers)</summary>
            <div className="mt-4 flex flex-col gap-4">
        <section>
              <h2 className="text-base font-semibold">Your Meta app</h2>
              <p className="mb-4 mt-1 text-sm text-muted">Entered once. The secret stays in your database and is never shown again.</p>
              <AppForm key={app ? "saved" : "new"} appId={app?.appId ?? ""} configId={app?.configId ?? ""} saved={!!app} />
              </section>

              <section>
                <h2 className="text-base font-semibold">For the Meta app</h2>
              <p className="mb-4 mt-1 text-sm text-muted">
                The first two go into the Meta app once, under Webhooks, Page, leadgen. The third goes under Facebook Login for Business,
                Settings, Valid OAuth Redirect URIs.
              </p>
              <dl className="flex flex-col gap-3 text-sm">
                <div>
                  <dt className="font-medium">Callback URL</dt>
                  <dd className="mt-1 break-all rounded-md bg-surface p-2 font-mono text-xs">{`${base}/api/facebook/webhook`}</dd>
                </div>
                <div>
                  <dt className="font-medium">Verify token</dt>
                  <dd className="mt-1 break-all rounded-md bg-surface p-2 font-mono text-xs">{verifyToken(process.env.DATABASE_URL ?? "")}</dd>
                </div>
                <div>
                  <dt className="font-medium">Redirect address</dt>
                  <dd className="mt-1 break-all rounded-md bg-surface p-2 font-mono text-xs">{redirectUri()}</dd>
                </div>
                <div>
                  <dt className="font-medium">Privacy policy</dt>
                  <dd className="mt-1 break-all rounded-md bg-surface p-2 font-mono text-xs">{`${base}/privacy`}</dd>
                </div>
              </dl>
            </section>
            </div>
          </details>
        )}

        <section className="rounded-lg border border-line bg-background p-5">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-base font-semibold">Latest leads received</h2>
            {waiting ? (
              <form action={retryLeadsAction}>
                <button type="submit" className="h-8 rounded-md border border-line px-3 text-xs font-semibold">
                  Try again
                </button>
              </form>
            ) : null}
          </div>
          {leads.length === 0 ? (
            <p className="text-sm text-muted">None yet.</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line text-sm">
              {leads.map((lead) => (
                <li key={lead.id} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-2">
                  <span>
                    {lead.contactId ? (
                      <Link href={`/contacts/${lead.contactId}`} className="font-medium text-accent hover:underline">
                        {lead.contactName}
                      </Link>
                    ) : (
                      <span className="font-medium">{STATUS[lead.status]}</span>
                    )}
                    {lead.status === "failed" && lead.error ? <span className="block text-xs text-danger">{lead.error}</span> : null}
                    {lead.answersProblem ? (
                      <span className="block text-xs text-muted">Choice answers not read from Facebook: {lead.answersProblem}</span>
                    ) : null}
                  </span>
                  <span className="text-xs text-muted">{formatDateTime(lead.receivedAt, user.timezone)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
