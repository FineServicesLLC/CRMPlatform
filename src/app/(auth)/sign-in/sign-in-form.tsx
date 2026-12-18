"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useActionState } from "react";
import { Field } from "@/components/field";
import { signInAction, type FormState } from "../actions";

const initial: FormState = {};

export function SignInForm() {
  const [state, action, pending] = useActionState(signInAction, initial);
  const justReset = useSearchParams().get("reset") === "1";
  return (
    <form action={action} className="flex flex-col gap-4">
      {justReset && !state.error ? (
        <p role="status" className="text-sm text-accent">
          Password changed. Sign in with your new password.
        </p>
      ) : null}
      <Field label="Email" name="email" type="email" autoComplete="username" required defaultValue={state.email} />
      <div className="flex flex-col gap-1.5">
        <Field label="Password" name="password" type="password" autoComplete="current-password" required />
        <Link href="/forgot-password" className="self-end py-1 text-sm font-medium text-accent">
          Forgot password?
        </Link>
      </div>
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
        {pending ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
