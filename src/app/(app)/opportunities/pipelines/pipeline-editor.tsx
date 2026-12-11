"use client";

import { useActionState } from "react";
import type { Pipeline } from "@/lib/opportunities";
import { editPipelineAction } from "../actions";

const input =
  "h-9 min-w-0 flex-1 rounded-md border border-line bg-background px-3 text-base font-normal outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25 md:text-sm";
const quiet = "h-9 shrink-0 rounded-md border border-line px-3 text-xs font-medium text-muted hover:text-foreground disabled:opacity-40";
const arrow = "flex size-9 shrink-0 items-center justify-center rounded-md border border-line text-sm text-muted hover:text-foreground disabled:opacity-30";

/** One pipeline, with everything an admin can change about it. */
export function PipelineEditor({ pipeline }: { pipeline: Pipeline }) {
  const [state, action, pending] = useActionState(editPipelineAction, {});
  const last = pipeline.stages.length - 1;

  return (
    <div className="flex flex-col gap-4">
      <form action={action} className="flex items-center gap-2">
        <input type="hidden" name="pipelineId" value={pipeline.id} />
        <label className="sr-only" htmlFor={`pipeline-${pipeline.id}`}>
          Pipeline name
        </label>
        <input
          id={`pipeline-${pipeline.id}`}
          key={pipeline.name}
          name="name"
          defaultValue={pipeline.name}
          required
          maxLength={100}
          autoComplete="off"
          className={`${input} font-semibold`}
        />
        <button type="submit" name="op" value="renamePipeline" disabled={pending} className={quiet}>
          Rename
        </button>
      </form>

      <div>
        <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted">Stages, in order</h3>
        <ol className="flex flex-col gap-2">
          {pipeline.stages.map((stage, index) => (
            <li key={stage.id}>
              <form action={action} className="flex items-center gap-2">
                <input type="hidden" name="stageId" value={stage.id} />
                <span className="w-5 shrink-0 text-right text-xs tabular-nums text-muted">{index + 1}</span>
                <label className="sr-only" htmlFor={`stage-${stage.id}`}>
                  Stage {index + 1} name
                </label>
                <input
                  id={`stage-${stage.id}`}
                  key={stage.name}
                  name="name"
                  defaultValue={stage.name}
                  required
                  maxLength={100}
                  autoComplete="off"
                  className={input}
                />
                <button type="submit" name="op" value="renameStage" disabled={pending} className={quiet}>
                  Save
                </button>
                <button type="submit" name="op" value="stageUp" disabled={pending || index === 0} className={arrow} aria-label={`Move ${stage.name} up`}>
                  ↑
                </button>
                <button type="submit" name="op" value="stageDown" disabled={pending || index === last} className={arrow} aria-label={`Move ${stage.name} down`}>
                  ↓
                </button>
                <button
                  type="submit"
                  name="op"
                  value="deleteStage"
                  formNoValidate
                  disabled={pending || last === 0}
                  className={`${arrow} hover:border-danger hover:text-danger`}
                  aria-label={`Delete ${stage.name}`}
                  title="Delete stage"
                >
                  ✕
                </button>
              </form>
            </li>
          ))}
        </ol>
      </div>

      <form action={action} className="flex items-center gap-2 pl-7">
        <input type="hidden" name="pipelineId" value={pipeline.id} />
        <label className="sr-only" htmlFor={`new-stage-${pipeline.id}`}>
          New stage name
        </label>
        <input
          id={`new-stage-${pipeline.id}`}
          key={pipeline.stages.length}
          name="name"
          placeholder="Add a stage"
          required
          maxLength={100}
          autoComplete="off"
          className={input}
        />
        <button type="submit" name="op" value="addStage" disabled={pending} className="h-9 shrink-0 rounded-md bg-accent px-3 text-xs font-semibold text-on-accent disabled:opacity-60">
          Add
        </button>
      </form>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-3">
        <p className="min-h-5 text-sm" aria-live="polite">
          {state.error ? (
            <span role="alert" className="text-danger">
              {state.error}
            </span>
          ) : state.saved ? (
            <span className="text-muted">{state.saved}</span>
          ) : null}
        </p>
        <details className="relative">
          <summary className="cursor-pointer list-none text-xs text-muted hover:text-danger">Delete pipeline</summary>
          <form action={action} className="absolute right-0 z-10 mt-1 w-64 rounded-md border border-line bg-background p-3 shadow-md">
            <input type="hidden" name="pipelineId" value={pipeline.id} />
            <p className="mb-2 text-xs text-muted">
              Only an empty pipeline can be deleted. Lead forms or Facebook leads set to drop people into it will stop adding opportunities.
            </p>
            <button type="submit" name="op" value="deletePipeline" disabled={pending} className="h-8 rounded-md border border-danger px-3 text-xs font-medium text-danger">
              Delete {pipeline.name}
            </button>
          </form>
        </details>
      </div>
    </div>
  );
}
