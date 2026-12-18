"use client";

import { useActionState } from "react";
import { Field } from "@/components/field";
import { CONFIRM_WORD } from "@/lib/delete-account-shared";
import { deleteAccountAction } from "./actions";

export function DeleteAccountForm() {
  const [state, action, pending] = useActionState(deleteAccountAction, {});
  return (
    <form action={action} className="flex flex-col gap-4">
      <Field label={`Type ${CONFIRM_WORD} to confirm`} name="confirm" autoComplete="off" autoCapitalize="characters" required />
      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className="h-10 rounded-md border border-danger px-4 text-sm font-semibold text-danger disabled:opacity-60">
          {pending ? "Deleting…" : "Delete my account"}
        </button>
        {state.error ? (
          <p role="alert" className="text-sm text-danger">
            {state.error}
          </p>
        ) : null}
      </div>
    </form>
  );
}
