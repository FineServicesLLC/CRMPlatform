"use client";

import { useActionState, useTransition, type FormEvent } from "react";
import { Field } from "@/components/field";
import { connectAiAction } from "./actions";

/** Submits by hand so a refused key keeps what was typed. */
export function AiKeyForm({ provider, label, hint, model, saved }: { provider: string; label: string; hint: string; model: string; saved: boolean }) {
  const [state, run, pending] = useActionState(connectAiAction, {});
  const [, startTransition] = useTransition();
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => run(data));
  };
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <input type="hidden" name="provider" value={provider} />
      <Field
        label={`${label} API key`}
        name="apiKey"
        id={`${provider}-key`}
        type="password"
        required
        autoComplete="off"
        hint={saved ? "A key is saved. Paste a new one only to replace it." : `${hint} It is stored in your database and never shown again.`}
      />
      <Field label="Model" name="model" id={`${provider}-model`} defaultValue={model} autoComplete="off" hint="Leave as is unless you know you want another." />
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={pending}
          className={`h-10 rounded-md px-4 text-sm font-semibold disabled:opacity-60 ${saved ? "border border-line" : "bg-accent text-on-accent"}`}
        >
          {pending ? `Checking with ${label}…` : saved ? "Replace key" : `Connect ${label}`}
        </button>
        {state.error ? (
          <p role="alert" className="text-sm text-danger">
            {state.error}
          </p>
        ) : state.saved ? (
          <p role="status" className="text-sm text-accent">
            {state.saved}
          </p>
        ) : null}
      </div>
    </form>
  );
}
