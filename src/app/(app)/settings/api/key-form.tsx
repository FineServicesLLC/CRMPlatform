"use client";

import { useActionState, useState } from "react";
import { createKeyAction, type KeyState } from "./actions";

const field = "mt-1 w-full rounded-md border border-line bg-background px-3 py-2 text-sm";

export function KeyForm() {
  const [state, action, pending] = useActionState<KeyState, FormData>(createKeyAction, {});
  const [copied, setCopied] = useState(false);

  return (
    <div className="grid gap-4">
      {state.key ? (
        <div className="rounded-md border border-accent bg-surface p-4 text-sm">
          <p className="font-medium">Your new key for “{state.name}”. Copy it now: it is shown only this once.</p>
          <p className="mt-2 break-all rounded bg-background p-2 font-mono text-xs">{state.key}</p>
          <button
            type="button"
            className="mt-3 rounded-md bg-accent px-3 py-1.5 text-sm font-medium text-white"
            onClick={async () => {
              await navigator.clipboard.writeText(state.key ?? "");
              setCopied(true);
            }}
          >
            {copied ? "Copied" : "Copy key"}
          </button>
          <p className="mt-3 text-muted">
            Paste it only where the helper keeps its secrets. Never put it in a chat, an email or a document.
          </p>
        </div>
      ) : null}
      <form action={action} className="flex max-w-md flex-wrap items-end gap-3">
        <label className="min-w-0 flex-1 text-sm font-medium">
          Who is this key for?
          <input name="name" required maxLength={60} placeholder="Claude" defaultValue={state.key ? "" : state.name} autoComplete="off" className={field} />
        </label>
        <button type="submit" disabled={pending} className="rounded-md bg-accent px-4 py-2 text-sm font-medium text-white disabled:opacity-60">
          {pending ? "Making…" : "Make a key"}
        </button>
      </form>
      {state.error ? <p className="text-sm text-red-600">{state.error}</p> : null}
    </div>
  );
}
