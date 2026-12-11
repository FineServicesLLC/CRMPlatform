"use client";

import { useActionState } from "react";
import { Field } from "@/components/field";
import { createPipelineAction } from "../actions";

export function NewPipelineForm() {
  const [state, action, pending] = useActionState(createPipelineAction, {});
  return (
    <form action={action} className="flex flex-col gap-4">
      <Field label="Pipeline name" name="name" autoComplete="off" required />
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Stages
        <textarea
          name="stages"
          rows={6}
          required
          className="rounded-md border border-line bg-background p-3 text-base font-normal outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25"
        />
        <span className="text-xs font-normal text-muted">One per line, in the order a lead moves through them.</span>
      </label>
      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className="h-10 rounded-md bg-accent px-4 text-sm font-semibold text-on-accent disabled:opacity-60">
          {pending ? "Creating…" : "Create pipeline"}
        </button>
        {state.error ? (
          <p role="alert" className="text-sm text-danger">
            {state.error}
          </p>
        ) : state.saved ? (
          <p role="status" className="text-sm text-muted">
            Created
          </p>
        ) : null}
      </div>
    </form>
  );
}
