import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { db } from "@/lib/db";
import { listPipelines } from "@/lib/opportunities";
import { requireUser } from "@/lib/session";
import { SectionHeader } from "../section-header";
import { NewPipelineForm } from "./new-pipeline-form";
import { PipelineEditor } from "./pipeline-editor";

export const metadata: Metadata = { title: "Pipelines" };

export default function PipelinesPage() {
  return (
    <>
      <SectionHeader active="Pipelines" />
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading pipelines…</p>}>
          <Pipelines />
        </Suspense>
      </div>
    </>
  );
}

async function Pipelines() {
  const user = await requireUser();
  const pipelines = await listPipelines(db(), { userId: user.userId, locationId: user.locationId });
  const isAdmin = user.role === "admin";
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="flex min-w-0 flex-col gap-4">
        {isAdmin ? (
          <p className="text-sm text-muted">
            Set these up to match how your business works. Rename anything, put stages in your own order, add or remove them.
          </p>
        ) : null}
        {pipelines.length === 0 ? (
          <p className="rounded-lg border border-line bg-background p-10 text-center text-sm text-muted">No pipelines yet.</p>
        ) : (
          pipelines.map((pipeline) => (
            <section key={pipeline.id} className="rounded-lg border border-line bg-background p-4">
              {isAdmin ? (
                <PipelineEditor pipeline={pipeline} />
              ) : (
                <>
                  <Link href={`/opportunities?pipeline=${pipeline.id}`} className="text-sm font-semibold">
                    {pipeline.name}
                  </Link>
                  <ol className="mt-2 flex flex-wrap gap-1.5 text-xs">
                    {pipeline.stages.map((stage) => (
                      <li key={stage.id} className="rounded-full bg-surface px-2.5 py-0.5">
                        {stage.name}
                      </li>
                    ))}
                  </ol>
                </>
              )}
            </section>
          ))
        )}
      </div>
      <section className="rounded-lg border border-line bg-background p-5">
        <h2 className="mb-4 text-base font-semibold">Create pipeline</h2>
        {isAdmin ? <NewPipelineForm /> : <p className="text-sm text-muted">Only an admin can create or change pipelines.</p>}
      </section>
    </div>
  );
}
