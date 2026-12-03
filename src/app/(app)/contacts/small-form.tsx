"use client";

import { useActionState, type ReactNode } from "react";
import type { SmallFormState } from "./actions";

type Props = {
  action: (previous: SmallFormState, form: FormData) => Promise<SmallFormState>;
  contactId: string;
  submitLabel: string;
  className?: string;
  children: ReactNode;
};

/** A short add form (tag, note, task) that shows what went wrong beside it. */
export function SmallForm({ action, contactId, submitLabel, className, children }: Props) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className={className}>
      <input type="hidden" name="id" value={contactId} />
      {children}
      <button
        type="submit"
        disabled={pending}
        className="h-9 shrink-0 rounded-md border border-line px-3 text-sm font-medium disabled:opacity-60"
      >
        {submitLabel}
      </button>
      {state.error ? (
        <p role="alert" className="w-full text-sm text-danger">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
