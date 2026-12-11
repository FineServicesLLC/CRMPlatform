import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { describeTrigger, listWorkflows, RECIPES, stageChoices, TRIGGERS } from "@/lib/workflows";
import { createFromRecipeAction, createWorkflowAction } from "./actions";
import { TriggerFields } from "./fields";

export const metadata: Metadata = { title: "Automation" };

export default function AutomationPage() {
  return (
    <>
      <header className="border-b border-line bg-background px-6 py-3">
        <h1 className="text-lg font-semibold">Automation</h1>
      </header>
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading workflows…</p>}>
          <Workflows />
        </Suspense>
      </div>
    </>
  );
}

const card = "rounded-lg border border-line bg-background";
const inputClass =
  "h-10 w-full min-w-0 rounded-md border border-line bg-background px-3 text-sm text-foreground outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";

async function Workflows() {
  const user = await requireUser();
  const actor = { userId: user.userId, locationId: user.locationId };
  const [workflows, stages] = await Promise.all([listWorkflows(db(), actor), stageChoices(db(), actor)]);
  const stageNames = Object.fromEntries(stages.map((stage) => [stage.id, stage.label]));
  const admin = user.role === "admin";

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
      <section className={card} aria-label="Workflows">
        {workflows.length ? (
          <ul className="divide-y divide-line">
            {workflows.map((workflow) => (
              <li key={workflow.id}>
                <Link href={`/automation/${workflow.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 p-4 hover:bg-surface">
                  <span className="min-w-0 flex-1">
                    <span className="block break-words text-sm font-semibold">{workflow.name}</span>
                    <span className="block break-words text-xs text-muted">
                      When: {describeTrigger(workflow.trigger, workflow.triggerConfig, stageNames)} · {workflow.stepCount}{" "}
                      {workflow.stepCount === 1 ? "step" : "steps"}
                    </span>
                  </span>
                  <span className="text-xs text-muted">
                    {workflow.active} in progress · {workflow.finished} finished
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      workflow.status === "published" ? "bg-accent text-on-accent" : "bg-surface text-muted"
                    }`}
                  >
                    {workflow.status === "published" ? "On" : "Off (draft)"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="p-10 text-center text-sm text-muted">
            No workflows yet. Start from one of the ready-made ones, or build your own.
          </p>
        )}
      </section>

      {admin ? (
        <div className="flex flex-col gap-4">
          <section className={`${card} p-5`} aria-label="Ready-made workflows">
            <h2 className="mb-1 text-base font-semibold">Ready-made</h2>
            <p className="mb-4 text-xs text-muted">Each one opens as a draft so you can look it over before turning it on.</p>
            <ul className="flex flex-col gap-3">
              {Object.entries(RECIPES).map(([key, recipe]) => (
                <li key={key} className="rounded-md border border-line p-3">
                  <p className="text-sm font-semibold">{recipe.name}</p>
                  <p className="mb-2 text-xs text-muted">{recipe.detail}</p>
                  <form action={createFromRecipeAction}>
                    <input type="hidden" name="recipe" value={key} />
                    <button type="submit" className="h-8 rounded-md border border-line px-3 text-xs font-medium hover:border-accent hover:text-accent">
                      Use this
                    </button>
                  </form>
                </li>
              ))}
            </ul>
          </section>
          <section className={`${card} p-5`} aria-label="New workflow">
            <h2 className="mb-4 text-base font-semibold">Build your own</h2>
            <ActionForm action={createWorkflowAction} submitLabel="Create workflow" className="flex flex-col gap-3">
              <label className="flex flex-col gap-1 text-xs text-muted">
                Name
                <input name="name" placeholder="New lead follow-up" autoComplete="off" className={inputClass} />
              </label>
              <TriggerFields triggers={TRIGGERS} stages={stages} />
            </ActionForm>
          </section>
        </div>
      ) : (
        <section className={`${card} p-5 text-sm text-muted`}>Only an admin can build or change workflows.</section>
      )}
    </div>
  );
}
