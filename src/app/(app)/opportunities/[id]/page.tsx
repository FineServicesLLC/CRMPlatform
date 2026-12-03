import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { db } from "@/lib/db";
import { getOpportunity, listPipelines, STATUSES } from "@/lib/opportunities";
import { requireUser } from "@/lib/session";
import { deleteOpportunityAction, updateOpportunityAction } from "../actions";
import { OpportunityForm } from "../opportunity-form";
import { SectionHeader } from "../section-header";

export const metadata: Metadata = { title: "Opportunity" };

export default function OpportunityPage({ params }: PageProps<"/opportunities/[id]">) {
  return (
    <>
      <SectionHeader />
      <div className="flex-1 bg-surface p-4 md:p-6">
        <section className="mx-auto max-w-lg rounded-lg border border-line bg-background p-5">
          <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
            <Edit params={params} />
          </Suspense>
        </section>
      </div>
    </>
  );
}

async function Edit({ params }: Pick<PageProps<"/opportunities/[id]">, "params">) {
  const user = await requireUser();
  const actor = { userId: user.userId, locationId: user.locationId };
  const { id } = await params;
  const [opportunity, pipelines] = await Promise.all([getOpportunity(db(), actor, id), listPipelines(db(), actor)]);
  if (!opportunity) notFound();

  return (
    <>
      <Link href={`/opportunities?pipeline=${opportunity.pipelineId}`} className="text-sm text-muted">
        ← Back to the board
      </Link>
      <h2 className="mt-2 text-base font-semibold">{opportunity.name}</h2>
      <p className="mb-5 text-sm text-muted">
        For{" "}
        <Link href={`/contacts/${opportunity.contactId}`} className="font-medium text-accent">
          {opportunity.contactName ?? "this contact"}
        </Link>
      </p>
      <OpportunityForm
        action={updateOpportunityAction}
        opportunityId={opportunity.id}
        pipelines={pipelines}
        contacts={[]}
        statuses={STATUSES}
        initial={{
          name: opportunity.name,
          contactId: opportunity.contactId,
          pipelineId: opportunity.pipelineId,
          stageId: opportunity.stageId,
          status: opportunity.status,
          value: String(opportunity.value),
          source: opportunity.source ?? "",
        }}
        submitLabel="Update"
      />
      <details className="mt-5 border-t border-line pt-4 text-sm">
        <summary className="cursor-pointer text-muted">Delete this opportunity</summary>
        <form action={deleteOpportunityAction} className="mt-3">
          <input type="hidden" name="id" value={opportunity.id} />
          <button type="submit" className="h-9 rounded-md border border-danger px-3 text-sm font-medium text-danger">
            Delete opportunity
          </button>
        </form>
      </details>
    </>
  );
}
