"use client";

import { useActionState, useTransition, type FormEvent } from "react";
import { Field } from "@/components/field";
import { saveConnectionAction } from "./actions";

type StageOption = { value: string; label: string };

export function ConnectionForm({
  pageId,
  stage,
  stages,
  connected,
}: {
  pageId: string;
  stage: string;
  stages: StageOption[];
  connected: boolean;
}) {
  const [state, action, pending] = useActionState(saveConnectionAction, {});
  const [, startTransition] = useTransition();
  // Submitted by hand so a refused save keeps what was typed and chosen.
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => action(data));
  };

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <Field
        label="Page ID"
        name="pageId"
        defaultValue={pageId}
        inputMode="numeric"
        required
        autoComplete="off"
        hint="The long number for your Facebook Page."
      />
      <Field
        label="Page access token"
        name="pageAccessToken"
        type="password"
        required={!connected}
        autoComplete="off"
        hint={connected ? "Saved. Leave blank to keep it, or paste a new one to replace it." : "From your Meta app. It is stored in your database and never shown again."}
      />
      <Field
        label="App secret"
        name="appSecret"
        type="password"
        required={!connected}
        autoComplete="off"
        hint={connected ? "Saved. Leave blank to keep it." : "From your Meta app, under App settings, Basic."}
      />
      <label htmlFor="stage" className="flex flex-col gap-1.5 text-sm font-medium">
        Put new leads on
        <select
          id="stage"
          name="stage"
          defaultValue={stage}
          className="h-10 rounded-md border border-line bg-background px-3 text-base font-normal outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25"
        >
          <option value="">Contacts only, no opportunity</option>
          {stages.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <span className="text-xs font-normal text-muted">Each new lead also gets an opportunity on this pipeline stage.</span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className="h-10 rounded-md bg-accent px-4 text-sm font-semibold text-white disabled:opacity-60">
          {pending ? "Checking with Facebook…" : connected ? "Save changes" : "Connect"}
        </button>
        {state.error ? (
          <p role="alert" className="text-sm text-danger">
            {state.error}
          </p>
        ) : null}
        {state.saved ? (
          <p role="status" className="text-sm text-accent">
            Connected. New leads will arrive here on their own.
          </p>
        ) : null}
      </div>
    </form>
  );
}
