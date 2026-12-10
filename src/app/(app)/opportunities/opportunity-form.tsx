"use client";

import { useActionState, useState, useTransition, type FormEvent } from "react";
import { Field } from "@/components/field";
import type { Pipeline } from "@/lib/opportunities";
import type { OpportunityFormState } from "./actions";

type Props = {
  action: (previous: OpportunityFormState, form: FormData) => Promise<OpportunityFormState>;
  pipelines: Pipeline[];
  contacts: { id: string; label: string }[];
  statuses: readonly string[];
  initial: Record<string, string>;
  opportunityId?: string;
  submitLabel: string;
};

const selectClass =
  "h-10 rounded-md border border-line bg-background px-3 text-base font-normal capitalize outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";

export function OpportunityForm({ action, pipelines, contacts, statuses, initial, opportunityId, submitLabel }: Props) {
  const [state, formAction, pending] = useActionState(action, {});
  // Submitting by hand keeps what was typed when the save is refused
  // (the browser's own form reset would wipe selects and tick boxes).
  const [, startTransition] = useTransition();
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => formAction(data));
  };

  const values = state.values ?? initial;
  const [pipelineId, setPipelineId] = useState(values.pipelineId || pipelines[0]?.id || "");
  const stages = pipelines.find((pipeline) => pipeline.id === pipelineId)?.stages ?? [];

  return (
    <form action={formAction} onSubmit={onSubmit} className="flex flex-col gap-4">
      {opportunityId ? <input type="hidden" name="id" value={opportunityId} /> : null}
      {opportunityId ? (
        <input type="hidden" name="contactId" value={values.contactId} />
      ) : (
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Contact
          <select name="contactId" defaultValue={values.contactId} required className={`${selectClass} normal-case`}>
            <option value="">Select a contact</option>
            {contacts.map((contact) => (
              <option key={contact.id} value={contact.id}>
                {contact.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <Field label="Opportunity name" name="name" autoComplete="off" required defaultValue={values.name} />
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Pipeline
        <select name="pipelineId" value={pipelineId} onChange={(event) => setPipelineId(event.target.value)} className={`${selectClass} normal-case`}>
          {pipelines.map((pipeline) => (
            <option key={pipeline.id} value={pipeline.id}>
              {pipeline.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Stage
        <select name="stageId" key={pipelineId} defaultValue={values.stageId} className={`${selectClass} normal-case`}>
          {stages.map((stage) => (
            <option key={stage.id} value={stage.id}>
              {stage.name}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Status
        <select name="status" defaultValue={values.status || "open"} className={selectClass}>
          {statuses.map((status) => (
            <option key={status} value={status}>
              {status}
            </option>
          ))}
        </select>
      </label>
      <Field label="Opportunity value" name="value" inputMode="decimal" autoComplete="off" defaultValue={values.value} />
      <Field label="Opportunity source" name="source" autoComplete="off" defaultValue={values.source} />
      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className="h-10 rounded-md bg-accent px-4 text-sm font-semibold text-on-accent disabled:opacity-60">
          {pending ? "Saving…" : submitLabel}
        </button>
        {state.error ? (
          <p role="alert" className="text-sm text-danger">
            {state.error}
          </p>
        ) : state.saved ? (
          <p role="status" className="text-sm text-muted">
            Saved
          </p>
        ) : null}
      </div>
    </form>
  );
}
