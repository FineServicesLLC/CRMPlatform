import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Icon } from "@/components/icons";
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
  "h-12 rounded-2xl md:rounded-md border border-line bg-background px-3 text-base outline-none md:h-9 md:text-sm focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";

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
        {user.role === "admin" ? (
          <Link href="/opportunities/pipelines" className="text-xs font-medium text-accent">
            Edit stages
          </Link>
        ) : null}
        <input type="search" name="q" defaultValue={search} placeholder="Search opportunities" aria-label="Search opportunities" className={`${inputClass} min-w-48 flex-1 md:ml-auto md:w-56 md:min-w-0 md:flex-none`} />
        <button type="submit" className="h-12 rounded-2xl md:rounded-md border border-line bg-background px-3 text-sm font-medium md:h-9">
          Show
        </button>
        <Link href={`/opportunities/new?pipeline=${chosen.id}`} className="flex h-12 w-full items-center justify-center gap-1.5 rounded-2xl border border-accent/40 bg-accent/10 px-3 text-sm font-bold text-accent md:h-9 md:w-auto md:rounded-md md:border-0 md:bg-accent md:font-semibold md:text-on-accent">
          <Icon name="plus" size={18} strokeWidth={2.4} className="md:hidden" />
          Add opportunity
        </Link>
      </form>
      <Board columns={board.columns} />
    </>
  );
}
