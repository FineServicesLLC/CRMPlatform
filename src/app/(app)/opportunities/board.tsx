"use client";

import Link from "next/link";
import { useOptimistic, useState, useTransition } from "react";
import type { BoardColumn } from "@/lib/opportunities";
import { Icon } from "@/components/icons";
import { moveOpportunityAction } from "./actions";

const money = (value: number) => value.toLocaleString("en-US", { style: "currency", currency: "USD" });
const whole = (value: number) => money(value).replace(/\.00$/, "");
/** A dot color per stage, in order, so each stage reads at a glance. */
const STAGE_DOTS = ["bg-amber-400", "bg-indigo-300", "bg-accent", "bg-zinc-400"];
const dot = (index: number) => STAGE_DOTS[index % STAGE_DOTS.length];
const daysSince = (from: Date) => Math.max(0, Math.floor((Date.now() - new Date(from).getTime()) / 86400000));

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
      {/* On a phone the stages stack down the screen; these tiles show each total and jump to it. */}
      <nav aria-label="Stages" className="mb-5 grid grid-cols-2 gap-2.5 md:hidden">
        {shown.map((column, index) => (
          <a key={column.id} href={`#stage-${column.id}`} className="rounded-2xl border border-line bg-background px-3.5 py-3">
            <span className="flex items-center gap-2 text-sm font-semibold text-muted">
              <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${dot(index)}`} />
              <span className="truncate">{column.name}</span>
            </span>
            <span className="mt-0.5 flex items-baseline justify-between gap-2">
              <span className="text-[26px] font-extrabold tabular-nums">{column.count}</span>
              <span className="truncate text-[15px] font-bold tabular-nums">{whole(column.total)}</span>
            </span>
          </a>
        ))}
      </nav>
      <div className="flex flex-col gap-6 md:flex-row md:items-start md:gap-3 md:overflow-x-auto md:pb-3">
        {shown.map((column, index) => (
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
              <h2 className="flex min-w-0 items-center gap-2 truncate text-xl font-bold tracking-tight md:text-sm md:font-semibold md:tracking-normal">
                <span aria-hidden="true" className={`size-2 shrink-0 rounded-full md:hidden ${dot(index)}`} />
                {column.name}
              </h2>
              <p className="shrink-0 text-sm text-muted md:text-xs">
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
              <p className="mt-2.5 rounded-xl border border-line bg-background px-4 py-3 text-muted md:hidden">Nothing in this stage.</p>
            ) : null}
            <ul className="mt-2.5 flex flex-col gap-3 empty:hidden md:mt-3 md:min-h-16 md:gap-2 md:empty:flex">
              {column.opportunities.map((item) => (
                <li
                  key={item.id}
                  draggable
                  onDragStart={(event) => {
                    event.dataTransfer.setData("text/plain", item.id);
                    event.dataTransfer.effectAllowed = "move";
                  }}
                  className={`relative rounded-xl border border-line p-4 md:cursor-grab md:rounded-lg md:p-3 md:text-sm ${item.status === "open" ? "bg-background" : "bg-line/50"}`}
                >
                  {/* Phone: a card with the job, its value, how long it has waited, and two big buttons. */}
                  <div className="md:hidden">
                    <Link href={`/opportunities/${item.id}`} className="flex items-start justify-between gap-3">
                      <span className="min-w-0 text-[19px] font-bold leading-snug tracking-tight">{item.name}</span>
                      <span className="shrink-0 text-[19px] font-extrabold tabular-nums">{whole(item.value)}</span>
                    </Link>
                    <p className="mt-1 truncate text-muted">{[item.contactName, item.source].filter(Boolean).join(" · ")}</p>
                    {item.status === "open" ? (
                      <p className="mt-3">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[13px] font-bold ${index === 0 ? "bg-warn/15 text-warn" : "bg-surface text-muted"}`}
                        >
                          <Icon name="clock" size={14} strokeWidth={2.4} />
                          {daysSince(item.createdAt) ? `Added ${daysSince(item.createdAt)}d ago` : "Added today"}
                        </span>
                      </p>
                    ) : (
                      <p className="mt-3 text-xs font-bold uppercase text-muted">{item.status}</p>
                    )}
                    <div className="mt-3 grid grid-cols-2 gap-2">
                      {item.contactPhone ? (
                        <a href={`tel:${item.contactPhone}`} className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-line bg-surface font-bold">
                          <Icon name="phone" size={18} strokeWidth={2.2} />
                          Call
                        </a>
                      ) : (
                        <Link
                          prefetch={false}
                          href={`/conversations?contact=${item.contactId}`}
                          className="flex h-12 items-center justify-center gap-2 rounded-2xl border border-line bg-surface font-bold"
                        >
                          <Icon name="inbox" size={18} strokeWidth={2.2} />
                          Message
                        </Link>
                      )}
                      {index === 0 && item.status === "open" ? (
                        <Link
                          href={`/payments?view=estimates&contact=${item.contactId}`}
                          className="flex h-12 items-center justify-center rounded-2xl bg-accent font-bold text-on-accent"
                        >
                          Send estimate
                        </Link>
                      ) : (
                        <Link href={`/opportunities/${item.id}`} className="flex h-12 items-center justify-center rounded-2xl bg-accent font-bold text-on-accent">
                          Open
                        </Link>
                      )}
                    </div>
                  </div>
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
