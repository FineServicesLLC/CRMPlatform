"use client";

import { useActionState } from "react";
import { Field } from "@/components/field";
import { setupAction, type FormState } from "../actions";

const initial: FormState = {};

export function SetupForm({ minPasswordLength }: { minPasswordLength: number }) {
  const [state, action, pending] = useActionState(setupAction, initial);
  return (
    <form action={action} className="flex flex-col gap-4">
      <Field label="Your name" name="name" autoComplete="name" required defaultValue={state.name} />
      <Field
        label="Business name"
        name="businessName"
        autoComplete="organization"
        required
        defaultValue={state.businessName}
      />
      <Field label="Email" name="email" type="email" autoComplete="username" required defaultValue={state.email} />
      <Field
        label="Password"
        name="password"
        type="password"
        autoComplete="new-password"
        required
        minLength={minPasswordLength}
        hint={`At least ${minPasswordLength} characters. A few random words works well.`}
      />
      <Field
        label="Password again"
        name="confirm"
        type="password"
        autoComplete="new-password"
        required
        minLength={minPasswordLength}
      />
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
        {pending ? "Creating…" : "Create account"}
      </button>
    </form>
  );
}
