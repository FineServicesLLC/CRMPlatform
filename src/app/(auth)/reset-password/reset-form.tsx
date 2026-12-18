"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Field } from "@/components/field";
import { resetPasswordAction, type FormState } from "../actions";

const initial: FormState = {};

export function ResetForm({ token }: { token: string }) {
  const [state, action, pending] = useActionState(resetPasswordAction, initial);
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="token" value={token} />
      <Field label="New password" name="password" type="password" autoComplete="new-password" minLength={12} required hint="At least 12 characters." />
      <Field label="Type it again" name="confirm" type="password" autoComplete="new-password" minLength={12} required />
      {state.error ? (
        <p role="alert" className="text-sm text-danger">
          {state.error}{" "}
          {/expired/.test(state.error) ? (
            <Link href="/forgot-password" className="font-medium text-accent">
              Get a new link
            </Link>
          ) : null}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={pending}
        className="h-10 rounded-md bg-accent px-4 text-sm font-semibold text-on-accent disabled:opacity-60"
      >
        {pending ? "Saving…" : "Save new password"}
      </button>
    </form>
  );
}
