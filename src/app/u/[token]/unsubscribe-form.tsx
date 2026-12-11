"use client";

import { useActionState } from "react";
import { unsubscribeAction } from "./actions";

export function UnsubscribeForm({ token, business }: { token: string; business: string }) {
  const [state, action, pending] = useActionState(unsubscribeAction, {});
  if (state.done) {
    return <p className="text-base">Done. You will not get any more emails from {business}.</p>;
  }
  return (
    <form action={action} className="flex flex-col items-start gap-3">
      <input type="hidden" name="token" value={token} />
      <p className="text-base">Stop getting emails from {business}?</p>
      <button type="submit" disabled={pending} className="h-11 rounded-md bg-accent px-5 text-sm font-medium text-on-accent disabled:opacity-60">
        {pending ? "One moment…" : "Yes, unsubscribe me"}
      </button>
      {state.error ? (
        <p role="alert" className="text-sm text-danger">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
