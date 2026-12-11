"use client";

import { useActionState } from "react";
import { renameFieldAction } from "./actions";

export function RenameField({ id, name }: { id: string; name: string }) {
  const [state, action, pending] = useActionState(renameFieldAction, {});
  return (
    <details className="relative inline-block text-left">
      <summary className="cursor-pointer list-none text-xs text-muted hover:text-foreground">Rename</summary>
      <form action={action} className="absolute right-0 z-10 mt-1 flex w-64 flex-col gap-2 rounded-md border border-line bg-background p-3 shadow-md">
        <input type="hidden" name="fieldId" value={id} />
        <label className="flex flex-col gap-1 text-xs font-medium">
          New name
          <input
            name="name"
            key={name}
            defaultValue={name}
            required
            maxLength={100}
            autoComplete="off"
            className="h-9 rounded-md border border-line bg-background px-2 text-base font-normal outline-none focus-visible:border-accent md:text-sm"
          />
        </label>
        <p className="text-xs text-muted">The unique key stays the same, so templates keep working.</p>
        <div className="flex items-center gap-2">
          <button type="submit" disabled={pending} className="h-8 rounded-md bg-accent px-3 text-xs font-semibold text-on-accent disabled:opacity-60">
            Save
          </button>
          {state.error ? (
            <span role="alert" className="text-xs text-danger">
              {state.error}
            </span>
          ) : state.saved ? (
            <span className="text-xs text-muted">Saved</span>
          ) : null}
        </div>
      </form>
    </details>
  );
}
