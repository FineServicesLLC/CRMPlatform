import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { db } from "@/lib/db";
import { getConnection, listLeads, verifyToken } from "@/lib/facebook-leads";
import { formatDateTime } from "@/lib/format";
import { listPipelines } from "@/lib/opportunities";
import { requireUser } from "@/lib/session";
import { SettingsHeader } from "../settings-header";
import { removeConnectionAction, retryLeadsAction } from "./actions";
import { ConnectionForm } from "./connection-form";

export const metadata: Metadata = { title: "Facebook leads" };

const STATUS: Record<string, string> = { imported: "Added", received: "Waiting", failed: "Needs a retry" };

export default function FacebookPage() {
  return (
    <>
      <SettingsHeader active="Facebook leads" />
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
          <Facebook />
        </Suspense>
      </div>
    </>
  );
}

async function Facebook() {
  const user = await requireUser();
  if (user.role !== "admin") return <p className="text-sm text-muted">Only an admin can connect Facebook.</p>;
  const actor = { userId: user.userId, locationId: user.locationId };
  const [connection, pipelines, leads] = await Promise.all([
    getConnection(db(), actor),
    listPipelines(db(), actor),
    listLeads(db(), actor),
  ]);
  const stages = pipelines.flatMap((pipeline) =>
    pipeline.stages.map((stage) => ({ value: `${pipeline.id}:${stage.id}`, label: `${pipeline.name}: ${stage.name}` })),
  );
  const base = (process.env.BETTER_AUTH_URL ?? "").replace(/\/+$/, "");
  const waiting = leads.some((lead) => lead.status !== "imported");

  return (
    <div className="grid max-w-5xl items-start gap-4 xl:grid-cols-2">
      <section className="rounded-lg border border-line bg-background p-5">
        <h2 className="text-base font-semibold">Facebook lead forms</h2>
        <p className="mb-5 mt-1 text-sm text-muted">
          When someone fills in a lead form on one of your Facebook or Instagram ads, they are added to Contacts within seconds, with the
          ad they came from and their answers.
        </p>
        {connection ? (
          <p className="mb-5 rounded-md border border-line bg-surface p-3 text-sm">
            Connected to <strong>{connection.pageName ?? connection.pageId}</strong>.
          </p>
        ) : null}
        <ConnectionForm
          pageId={connection?.pageId ?? ""}
          stage={connection?.pipelineId && connection.stageId ? `${connection.pipelineId}:${connection.stageId}` : ""}
          stages={stages}
          connected={!!connection}
        />
        {connection ? (
          <form action={removeConnectionAction} className="mt-5 border-t border-line pt-4">
            <button type="submit" className="text-sm text-muted hover:text-danger">
              Disconnect Facebook
            </button>
          </form>
        ) : null}
      </section>

      <div className="flex flex-col gap-4">
        <section className="rounded-lg border border-line bg-background p-5">
          <h2 className="text-base font-semibold">For the Meta app</h2>
          <p className="mb-4 mt-1 text-sm text-muted">These two go into the Meta app once, under Webhooks, Page, leadgen.</p>
          <dl className="flex flex-col gap-3 text-sm">
            <div>
              <dt className="font-medium">Callback URL</dt>
              <dd className="mt-1 break-all rounded-md bg-surface p-2 font-mono text-xs">{`${base}/api/facebook/webhook`}</dd>
            </div>
            <div>
              <dt className="font-medium">Verify token</dt>
              <dd className="mt-1 break-all rounded-md bg-surface p-2 font-mono text-xs">{verifyToken(process.env.DATABASE_URL ?? "")}</dd>
            </div>
          </dl>
        </section>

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
