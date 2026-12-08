"use client";

import { useActionState } from "react";
import { tryAgentAction, type TryState } from "./actions";

/** Type what a customer might say and read what the agent would draft. */
export function TryAgent({ agentId, disabled }: { agentId: string; disabled?: string }) {
  const [state, action, pending] = useActionState<TryState, FormData>(tryAgentAction, {});
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="id" value={agentId} />
      <label className="flex min-w-0 flex-col gap-1 text-xs text-muted">
        Try it: type what a customer might say
        <textarea
          name="message"
          rows={2}
          required
          maxLength={1000}
          defaultValue={state.asked ?? ""}
          placeholder="How much for a two car garage?"
          className="w-full min-w-0 rounded-md border border-line bg-background px-3 py-2 text-sm text-foreground outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25"
        />
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="submit"
          disabled={pending || Boolean(disabled)}
          className="h-9 rounded-md border border-line px-3 text-xs font-medium hover:border-accent hover:text-accent disabled:opacity-60"
        >
          {pending ? "Writing…" : "See its reply"}
        </button>
        {disabled ? <p className="min-w-0 flex-1 text-xs text-muted">{disabled}</p> : null}
      </div>
      {state.error ? (
        <p role="alert" className="text-sm text-danger">
          {state.error}
        </p>
      ) : null}
      {state.reply ? (
        <div className="rounded-md bg-surface px-3 py-2 text-sm">
          <p className="mb-1 text-xs text-muted">What it would draft (nothing was sent)</p>
          <p className="whitespace-pre-wrap">{state.reply}</p>
        </div>
      ) : null}
    </form>
  );
}
