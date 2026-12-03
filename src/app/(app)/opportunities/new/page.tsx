import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { listContactOptions } from "@/lib/contacts";
import { db } from "@/lib/db";
import { listPipelines, STATUSES } from "@/lib/opportunities";
import { requireUser } from "@/lib/session";
import { createOpportunityAction } from "../actions";
import { OpportunityForm } from "../opportunity-form";
import { SectionHeader } from "../section-header";

export const metadata: Metadata = { title: "Add opportunity" };

export default function NewOpportunityPage({ searchParams }: PageProps<"/opportunities/new">) {
  return (
    <>
      <SectionHeader />
      <div className="flex-1 bg-surface p-4 md:p-6">
        <section className="mx-auto max-w-lg rounded-lg border border-line bg-background p-5">
          <Link href="/opportunities" className="text-sm text-muted">
            ← Back to the board
          </Link>
          <h2 className="mb-5 mt-2 text-base font-semibold">Add opportunity</h2>
          <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
            <NewForm searchParams={searchParams} />
          </Suspense>
        </section>
      </div>
    </>
  );
}

async function NewForm({ searchParams }: Pick<PageProps<"/opportunities/new">, "searchParams">) {
  const user = await requireUser();
  const actor = { userId: user.userId, locationId: user.locationId };
  const params = await searchParams;
  const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
  const [pipelines, contacts] = await Promise.all([listPipelines(db(), actor), listContactOptions(db(), actor)]);
  if (pipelines.length === 0) return <p className="text-sm text-muted">Create a pipeline first, under Pipelines.</p>;
  if (contacts.length === 0) return <p className="text-sm text-muted">Add a contact first. Every opportunity belongs to a contact.</p>;
  return (
    <OpportunityForm
      action={createOpportunityAction}
      pipelines={pipelines}
      contacts={contacts}
      statuses={STATUSES}
      initial={{ pipelineId: one(params.pipeline), contactId: one(params.contact) }}
      submitLabel="Create"
    />
  );
}
