"use client";

import { useActionState, useEffect, useRef, type ReactNode } from "react";

export type ActionFormState = { error?: string; saved?: number };

type Props = {
  action: (previous: ActionFormState, form: FormData) => Promise<ActionFormState>;
  submitLabel: string;
  className?: string;
  children: ReactNode;
};

/** A form that shows what went wrong beside it and clears itself once saved. */
export function ActionForm({ action, submitLabel, className, children }: Props) {
  const [state, formAction, pending] = useActionState(action, {});
  const form = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.saved) form.current?.reset();
  }, [state.saved]);
  return (
    <form ref={form} action={formAction} className={className}>
      {children}
      <button
        type="submit"
        disabled={pending}
        className="h-9 shrink-0 rounded-md bg-accent px-4 text-sm font-medium text-on-accent disabled:opacity-60"
      >
        {pending ? "Saving…" : submitLabel}
      </button>
      {state.error ? (
        <p role="alert" className="w-full text-sm text-danger">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
