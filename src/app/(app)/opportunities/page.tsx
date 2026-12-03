import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { db } from "@/lib/db";
import { getBoard, listPipelines } from "@/lib/opportunities";
import { requireUser } from "@/lib/session";
import { Board } from "./board";
import { SectionHeader } from "./section-header";

export const metadata: Metadata = { title: "Opportunities" };

export default function OpportunitiesPage({ searchParams }: PageProps<"/opportunities">) {
  return (
    <>
      <SectionHeader />
      <div className="min-w-0 flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading the board…</p>}>
          <BoardView searchParams={searchParams} />
        </Suspense>
      </div>
    </>
  );
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? "";
const inputClass =
  "h-9 rounded-md border border-line bg-background px-3 text-sm outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";

async function BoardView({ searchParams }: Pick<PageProps<"/opportunities">, "searchParams">) {
  const user = await requireUser();
  const actor = { userId: user.userId, locationId: user.locationId };
  const params = await searchParams;
  const pipelines = await listPipelines(db(), actor);

  if (pipelines.length === 0) {
    return (
      <p className="rounded-lg border border-dashed border-line bg-background p-10 text-center text-sm text-muted">
        No pipeline yet.{" "}
        <Link href="/opportunities/pipelines" className="font-medium text-accent">
          Create one
        </Link>{" "}
        to start tracking opportunities.
      </p>
    );
  }

  const search = first(params.q);
  const chosen = pipelines.find((pipeline) => pipeline.id === first(params.pipeline)) ?? pipelines[0];
  const board = await getBoard(db(), actor, chosen.id, { search });
  if (!board) return null;

  return (
    <>
      <form className="mb-4 flex flex-wrap items-center gap-3">
        <select name="pipeline" defaultValue={chosen.id} aria-label="Pipeline" className={`${inputClass} font-medium`}>
          {pipelines.map((pipeline) => (
            <option key={pipeline.id} value={pipeline.id}>
              {pipeline.name}
            </option>
          ))}
        </select>
        <span className="rounded-full bg-accent/10 px-3 py-1 text-xs font-semibold text-accent">
          {board.count} {board.count === 1 ? "opportunity" : "opportunities"}
        </span>
        <input type="search" name="q" defaultValue={search} placeholder="Search opportunities" aria-label="Search opportunities" className={`${inputClass} ml-auto w-56`} />
        <button type="submit" className="h-9 rounded-md border border-line bg-background px-3 text-sm font-medium">
          Show
        </button>
        <Link href={`/opportunities/new?pipeline=${chosen.id}`} className="flex h-9 items-center rounded-md bg-accent px-3 text-sm font-semibold text-white">
          Add opportunity
        </Link>
      </form>
      <Board columns={board.columns} />
    </>
  );
}
