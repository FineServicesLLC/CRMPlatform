import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { getAiSettings, isAiProvider, type AiSettings } from "@/lib/ai";
import { channelsOn, type ChannelsOn } from "@/lib/message-services";
import { requireUser } from "@/lib/session";
import {
  ACTIONS,
  describeStep,
  describeTrigger,
  getWorkflow,
  listRuns,
  stageChoices,
  TRIGGERS,
  type Config,
  type Run,
} from "@/lib/workflows";
import {
  addStepAction,
  deleteWorkflowAction,
  moveStepAction,
  removeStepAction,
  setPublishedAction,
  stopRunAction,
  updateWorkflowAction,
} from "../actions";
import { StepFields, TriggerFields } from "../fields";

export const metadata: Metadata = { title: "Workflow" };

export default function WorkflowPage({ params }: PageProps<"/automation/[id]">) {
  return (
    <>
      <header className="flex items-center gap-3 border-b border-line bg-background px-6 py-3">
        <Link href="/automation" className="text-sm text-muted hover:text-foreground">
          ‹ Automation
        </Link>
        <h1 className="text-lg font-semibold">Workflow</h1>
      </header>
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
          <Builder params={params} />
        </Suspense>
      </div>
    </>
  );
}

const card = "rounded-lg border border-line bg-background";
const inputClass =
  "h-10 w-full min-w-0 rounded-md border border-line bg-background px-3 text-sm text-foreground outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";
const small = "flex h-7 w-7 items-center justify-center rounded border border-line text-xs text-muted hover:border-accent hover:text-accent disabled:opacity-30";

const RUN_LABEL: Record<Run["status"], string> = {
  waiting: "In progress",
  done: "Finished",
  failed: "Failed",
  stopped: "Stopped",
};

/** Says why an AI step would be skipped right now, if it would. */
function AiNote({ config, ai, channels }: { config: Config; ai: AiSettings; channels: ChannelsOn }) {
  const provider = String(config.provider);
  const why = !ai.pro
    ? "Skipped until this business is on the Pro plan."
    : !isAiProvider(provider) || !ai.connected[provider]
      ? `Skipped until ${provider === "chatgpt" ? "ChatGPT" : "Claude"} is connected in Settings, Integrations.`
      : (config.deliver === "sms" && !channels.sms) || (config.deliver === "email" && !channels.email)
        ? `Written but not sent until ${config.deliver === "sms" ? "texting" : "email"} is connected in Settings.`
        : null;
  return why ? <span className="block text-xs text-muted">{why}</span> : null;
}

async function Builder({ params }: Pick<PageProps<"/automation/[id]">, "params">) {
  const user = await requireUser();
  const { id } = await params;
  const actor = { userId: user.userId, locationId: user.locationId };
  const workflow = await getWorkflow(db(), actor, id);
  if (!workflow) notFound();
  const [stages, runs, channels, ai] = await Promise.all([
    stageChoices(db(), actor),
    listRuns(db(), actor, id),
    channelsOn(db(), user.locationId),
    getAiSettings(db(), user.locationId),
  ]);
  const stageNames = Object.fromEntries(stages.map((stage) => [stage.id, stage.label]));
  const admin = user.role === "admin";
  const on = workflow.status === "published";

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
      <div className="flex min-w-0 flex-col gap-4">
        <section className={`${card} flex flex-wrap items-center gap-3 p-4`}>
          <div className="min-w-0 flex-1">
            <h2 className="break-words text-base font-semibold">{workflow.name}</h2>
            <p className="text-xs text-muted">
              {on
                ? "On: contacts are going through it as the trigger happens."
                : "Off: nothing happens until you turn it on."}
            </p>
          </div>
          {admin ? (
            <ActionForm
              action={setPublishedAction}
              submitLabel={on ? "Turn off" : "Turn on"}
              className="flex flex-wrap items-center justify-end gap-2"
            >
              <input type="hidden" name="id" value={workflow.id} />
              <input type="hidden" name="published" value={on ? "false" : "true"} />
            </ActionForm>
          ) : null}
        </section>

        <section className={card} aria-label="Steps">
          <div className="border-b border-line p-4">
            <p className="text-xs font-semibold text-muted">When</p>
            <p className="break-words text-sm font-medium">{describeTrigger(workflow.trigger, workflow.triggerConfig, stageNames)}</p>
          </div>
          {workflow.steps.length ? (
            <ol className="divide-y divide-line">
              {workflow.steps.map((step, index) => (
                <li key={step.id} className="flex items-center gap-3 p-4 text-sm">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent/10 text-xs font-semibold text-accent">
                    {index + 1}
                  </span>
                  <span className="min-w-0 flex-1 break-words">
                    {describeStep(step.action, step.config, stageNames)}
                    {(step.action === "send_sms" && !channels.sms) || (step.action === "send_email" && !channels.email) ? (
                      <span className="block text-xs text-muted">
                        Skipped until {step.action === "send_sms" ? "texting" : "email"} is connected in Settings.
                      </span>
                    ) : null}
                    {step.action === "ai_message" ? <AiNote config={step.config} ai={ai} channels={channels} /> : null}
                  </span>
                  {admin ? (
                    <span className="flex shrink-0 gap-1">
                      {(["up", "down"] as const).map((direction) => (
                        <form key={direction} action={moveStepAction}>
                          <input type="hidden" name="stepId" value={step.id} />
                          <input type="hidden" name="direction" value={direction} />
                          <button
                            type="submit"
                            disabled={direction === "up" ? index === 0 : index === workflow.steps.length - 1}
                            aria-label={`Move step ${index + 1} ${direction}`}
                            className={small}
                          >
                            {direction === "up" ? "▲" : "▼"}
                          </button>
                        </form>
                      ))}
                      <form action={removeStepAction}>
                        <input type="hidden" name="stepId" value={step.id} />
                        <button type="submit" aria-label={`Remove step ${index + 1}`} className={`${small} hover:border-danger hover:text-danger`}>
                          ✕
                        </button>
                      </form>
                    </span>
                  ) : null}
                </li>
              ))}
            </ol>
          ) : (
            <p className="p-6 text-center text-sm text-muted">No steps yet. Add the first one on the right.</p>
          )}
        </section>

        <section className={card} aria-label="History">
          <h2 className="border-b border-line px-4 py-3 text-sm font-semibold">Who has gone through it</h2>
          {runs.length ? (
            <ul className="divide-y divide-line">
              {runs.map((run) => (
                <li key={run.id} className="p-4 text-sm">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <Link href={`/contacts/${run.contactId}`} className="font-medium text-accent hover:underline">
                      {run.contactName}
                    </Link>
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${run.status === "failed" ? "bg-danger/10 text-danger" : "bg-surface text-muted"}`}>
                      {RUN_LABEL[run.status]}
                    </span>
                    <span className="text-xs text-muted">
                      Started {formatDateTime(run.dateAdded, user.timezone)}
                      {run.status === "waiting" && run.nextPosition > 0
                        ? ` · next step ${formatDateTime(run.runAt, user.timezone)}`
                        : ""}
                    </span>
                    {admin && run.status === "waiting" ? (
                      <form action={stopRunAction} className="ml-auto">
                        <input type="hidden" name="runId" value={run.id} />
                        <button type="submit" className="text-xs text-muted hover:text-danger">
                          Take out
                        </button>
                      </form>
                    ) : null}
                  </div>
                  {run.log.length ? (
                    <ul className="mt-2 flex flex-col gap-0.5 text-xs text-muted">
                      {run.log.map((entry, index) => (
                        <li key={index}>
                          {entry.action === "wait"
                            ? `Wait until ${formatDateTime(new Date(entry.result.replace("Waiting until ", "")), user.timezone)}`
                            : entry.result}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="p-6 text-center text-sm text-muted">Nobody yet.</p>
          )}
        </section>
      </div>

      {admin ? (
        <div className="flex flex-col gap-4">
          <section className={`${card} p-5`} aria-label="Add a step">
            <h2 className="mb-4 text-base font-semibold">Add a step</h2>
            <ActionForm action={addStepAction} submitLabel="Add step" className="flex flex-col gap-3">
              <input type="hidden" name="id" value={workflow.id} />
              <StepFields actions={ACTIONS} stages={stages} />
            </ActionForm>
          </section>
          <section className={`${card} p-5`} aria-label="Settings">
            <h2 className="mb-4 text-base font-semibold">Settings</h2>
            <ActionForm action={updateWorkflowAction} submitLabel="Save" className="flex flex-col gap-3">
              <input type="hidden" name="id" value={workflow.id} />
              <label className="flex flex-col gap-1 text-xs text-muted">
                Name
                <input name="name" defaultValue={workflow.name} autoComplete="off" className={inputClass} />
              </label>
              <TriggerFields triggers={TRIGGERS} stages={stages} initial={workflow.trigger} values={workflow.triggerConfig} />
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" name="allowReentry" defaultChecked={workflow.allowReentry} className="mt-1" />
                <span>
                  Let a contact go through more than once
                  <span className="block text-xs text-muted">Off: each contact goes through one time only.</span>
                </span>
              </label>
            </ActionForm>
            <details className="mt-4 border-t border-line pt-4 text-sm">
              <summary className="cursor-pointer text-muted">Delete this workflow</summary>
              <form action={deleteWorkflowAction} className="mt-3">
                <input type="hidden" name="id" value={workflow.id} />
                <p className="mb-3 text-muted">The workflow and its history are removed. Tasks, notes and tags it already made stay.</p>
                <button type="submit" className="h-9 rounded-md border border-danger px-3 text-sm font-medium text-danger">
                  Delete workflow
                </button>
              </form>
            </details>
          </section>
        </div>
      ) : null}
    </div>
  );
}
