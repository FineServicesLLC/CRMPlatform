"use client";

import Link from "next/link";
import { useOptimistic, useState, useTransition } from "react";
import type { BoardColumn } from "@/lib/opportunities";
import { moveOpportunityAction } from "./actions";

const money = (value: number) => value.toLocaleString("en-US", { style: "currency", currency: "USD" });

/** The pipeline as columns. Drag a card to another column to move it. */
export function Board({ columns }: { columns: BoardColumn[] }) {
  const [shown, moveShown] = useOptimistic(columns, (current, move: { id: string; stageId: string }) => {
    const card = current.flatMap((column) => column.opportunities).find((item) => item.id === move.id);
    if (!card) return current;
    return current.map((column) => {
      const opportunities =
        column.id === move.stageId
          ? [{ ...card, stageId: move.stageId }, ...column.opportunities.filter((item) => item.id !== move.id)]
          : column.opportunities.filter((item) => item.id !== move.id);
      return { ...column, opportunities, count: opportunities.length, total: opportunities.reduce((sum, item) => sum + item.value, 0) };
    });
  });
  const [over, setOver] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  const drop = (id: string, stageId: string) => {
    setOver(null);
    const from = shown.find((column) => column.opportunities.some((item) => item.id === id));
    if (!id || !from || from.id === stageId) return;
    startTransition(async () => {
      moveShown({ id, stageId });
      const result = await moveOpportunityAction(id, stageId);
      setError(result.error ?? null);
    });
  };

  return (
    <>
      {error ? (
        <p role="alert" className="mb-3 text-sm text-danger">
          {error}
        </p>
      ) : null}
      {/* On a phone the stages stack down the screen, and these chips jump to one. */}
      <nav aria-label="Stages" className="-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 pb-1 md:hidden">
        {shown.map((column) => (
          <a
            key={column.id}
            href={`#stage-${column.id}`}
            className="flex h-9 shrink-0 items-center gap-1.5 rounded-full bg-background px-3.5 text-sm font-medium shadow-sm ring-1 ring-line"
          >
            {column.name}
            <span className="tabular-nums text-muted">{column.count}</span>
          </a>
        ))}
      </nav>
      <div className="flex flex-col gap-6 md:flex-row md:items-start md:gap-3 md:overflow-x-auto md:pb-3">
        {shown.map((column) => (
          <section
            key={column.id}
            id={`stage-${column.id}`}
            aria-label={column.name}
            onDragOver={(event) => {
              event.preventDefault();
              setOver(column.id);
            }}
            onDragLeave={() => setOver((current) => (current === column.id ? null : current))}
            onDrop={(event) => {
              event.preventDefault();
              drop(event.dataTransfer.getData("text/plain"), column.id);
            }}
            className={`flex scroll-mt-20 flex-col rounded-lg md:w-72 md:shrink-0 ${over === column.id ? "outline outline-2 outline-accent" : ""}`}
          >
            <header className="flex items-baseline justify-between gap-3 px-4 md:block md:rounded-lg md:border md:border-line md:bg-background md:px-3 md:py-2">
              <h2 className="truncate text-[13px] font-semibold uppercase tracking-wide text-muted md:text-sm md:normal-case md:tracking-normal md:text-foreground">
                {column.name}
              </h2>
              <p className="shrink-0 text-[13px] text-muted md:text-xs">
                <span className="md:hidden">{column.count} · </span>
                <span className="hidden md:inline">
                  {column.count} {column.count === 1 ? "opportunity" : "opportunities"}{" "}
                </span>
                <span className="font-semibold text-foreground">
                  <span className="md:hidden">{money(column.total).replace(/\.00$/, "")}</span>
                  <span className="hidden md:inline">{money(column.total)}</span>
                </span>
              </p>
            </header>
            {column.opportunities.length === 0 ? (
              <p className="mt-2 rounded-lg bg-background px-4 py-3 text-sm text-muted md:hidden">Nothing in this stage.</p>
            ) : null}
            <ul className="mt-2 flex flex-col overflow-hidden rounded-lg bg-background empty:hidden md:mt-3 md:min-h-16 md:gap-2 md:overflow-visible md:bg-transparent md:empty:flex">
              {column.opportunities.map((item) => (
                <li
                  key={item.id}
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.setData("text/plain", item.id);
                    event.dataTransfer.effectAllowed = "move";
                  }}
                  className={`relative border-t border-line first:border-t-0 md:cursor-grab md:rounded-lg md:border md:first:border-t md:p-3 md:text-sm ${item.status === "open" ? "bg-background" : "bg-line/50"}`}
                >
                  {/* Phone: one tappable row, name and contact on the left, value on the right. */}
                  <Link href={`/opportunities/${item.id}`} className="flex items-center gap-3 px-4 py-3 md:hidden">
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{item.name}</span>
                      <span className="block truncate text-sm text-muted">
                        {[item.contactName, item.source].filter(Boolean).join(" · ")}
                      </span>
                    </span>
                    <span className="shrink-0 text-right">
                      <span className="block font-semibold tabular-nums">{money(item.value).replace(/\.00$/, "")}</span>
                      {item.status !== "open" ? (
                        <span className="block text-xs font-semibold uppercase text-muted">{item.status}</span>
                      ) : null}
                    </span>
                  </Link>
                  <div className="hidden items-start gap-2 md:flex">
                    <Link href={`/opportunities/${item.id}`} className="min-w-0 flex-1 truncate font-medium" draggable={false}>
                      {item.name}
                    </Link>
                    {item.status !== "open" ? (
                      <span className="shrink-0 rounded border border-line bg-background px-1.5 text-[0.65rem] font-semibold uppercase">
                        {item.status}
                      </span>
                    ) : null}
                  </div>
                  <dl className="mt-2 hidden grid-cols-[5rem_1fr] gap-y-1 text-xs text-muted md:grid">
                    <dt>Contact:</dt>
                    <dd className="truncate">{item.contactName ?? ""}</dd>
                    <dt>Source:</dt>
                    <dd className="truncate">{item.source ?? ""}</dd>
                    <dt>Value:</dt>
                    <dd className="tabular-nums">{money(item.value)}</dd>
                  </dl>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </>
  );
}
