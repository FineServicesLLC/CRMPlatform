"use client";

import { useActionState } from "react";
import { createDemoAction, type DemoState } from "./actions";

const field = "mt-1 w-full rounded-md border border-line bg-background px-3 py-2 text-sm";

export function DemoForm() {
  const [state, action, pending] = useActionState<DemoState, FormData>(createDemoAction, {});

  if (state.done) {
    return (
      <p className="rounded-md border border-line bg-surface p-4 text-sm">
        Done. The demo sign-in is <strong>{state.done}</strong> with the password you just typed. It opens a
        practice business called Demo Flooring Co with made-up customers.
      </p>
    );
  }

  return (
    <form action={action} className="grid max-w-md gap-4">
      <label className="text-sm font-medium">
        Email for the demo sign-in
        <input name="email" type="email" required defaultValue={state.email} autoComplete="off" className={field} />
      </label>
      <label className="text-sm font-medium">
        Password (at least 12 characters)
        <input name="password" type="password" required minLength={12} autoComplete="new-password" className={field} />
      </label>
      <label className="text-sm font-medium">
        Password again
        <input name="confirm" type="password" required minLength={12} autoComplete="new-password" className={field} />
      </label>
      {state.error ? <p className="text-sm text-red-600">{state.error}</p> : null}
      <button
        type="submit"
        disabled={pending}
        className="w-fit rounded-md bg-accent px-4 py-2 text-sm font-medium text-on-accent disabled:opacity-60"
      >
        {pending ? "Creating…" : "Create demo account"}
      </button>
    </form>
  );
}
