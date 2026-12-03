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
      <div className="flex items-start gap-3 overflow-x-auto pb-3">
        {shown.map((column) => (
          <section
            key={column.id}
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
            className={`flex w-72 shrink-0 flex-col rounded-lg ${over === column.id ? "outline outline-2 outline-accent" : ""}`}
          >
            <header className="rounded-lg border border-line bg-background px-3 py-2">
              <h2 className="truncate text-sm font-semibold">{column.name}</h2>
              <p className="text-xs text-muted">
                {column.count} {column.count === 1 ? "opportunity" : "opportunities"}{" "}
                <span className="font-semibold text-foreground">{money(column.total)}</span>
              </p>
            </header>
            <ul className="mt-3 flex min-h-16 flex-col gap-2">
              {column.opportunities.map((item) => (
                <li
                  key={item.id}
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.setData("text/plain", item.id);
                    event.dataTransfer.effectAllowed = "move";
                  }}
                  className={`cursor-grab rounded-lg border border-line p-3 text-sm ${item.status === "open" ? "bg-background" : "bg-line/50"}`}
                >
                  <div className="flex items-start gap-2">
                    <Link href={`/opportunities/${item.id}`} className="min-w-0 flex-1 truncate font-medium" draggable={false}>
                      {item.name}
                    </Link>
                    {item.status !== "open" ? (
                      <span className="shrink-0 rounded border border-line bg-background px-1.5 text-[0.65rem] font-semibold uppercase">
                        {item.status}
                      </span>
                    ) : null}
                  </div>
                  <dl className="mt-2 grid grid-cols-[5rem_1fr] gap-y-1 text-xs text-muted">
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
