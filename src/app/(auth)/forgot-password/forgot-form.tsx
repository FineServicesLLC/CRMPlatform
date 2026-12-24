"use client";

import { useActionState } from "react";
import { Field } from "@/components/field";
import { forgotPasswordAction, type FormState } from "../actions";

const initial: FormState = {};

export function ForgotForm() {
  const [state, action, pending] = useActionState(forgotPasswordAction, initial);
  if (state.sent) {
    return (
      <p role="status" className="rounded-md border border-line bg-background p-4 text-sm">
        If <strong>{state.email}</strong> has a Pipeline HQ password, a reset link is on its way. Check your inbox and
        spam folder. The link works for 1 hour.
      </p>
    );
  }
  return (
    <form action={action} className="flex flex-col gap-4">
      <Field label="Email" name="email" type="email" autoComplete="username" required defaultValue={state.email} />
      {state.error ? (
        <p role="alert" className="text-sm text-danger">
          {state.error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={pending}
        className="h-10 rounded-md bg-accent px-4 text-sm font-semibold text-on-accent disabled:opacity-60"
      >
        {pending ? "Sending…" : "Send reset link"}
      </button>
    </form>
  );
}
