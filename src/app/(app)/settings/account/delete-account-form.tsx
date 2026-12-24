"use client";

import { useActionState, useRef } from "react";
import { deleteAccountAction } from "./actions";

export function DeleteAccountForm() {
  const [state, action, pending] = useActionState(deleteAccountAction, {});
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        className="h-11 rounded-md border border-danger px-4 text-sm font-semibold text-danger"
      >
        Delete my account
      </button>
      <dialog
        ref={dialog}
        role="alertdialog"
        aria-labelledby="delete-account-title"
        aria-describedby="delete-account-warning"
        // Once the deletion is running, Escape must not hide it.
        onCancel={(event) => {
          if (pending) event.preventDefault();
        }}
        className="m-auto w-[calc(100%-2.5rem)] max-w-sm rounded-lg border border-line bg-background p-5 text-foreground backdrop:bg-black/60"
      >
        <form action={action}>
          <h3 id="delete-account-title" className="text-base font-semibold">
            Delete your account?
          </h3>
          <p id="delete-account-warning" className="mt-2 text-sm text-muted">
            This is permanent and can&apos;t be undone.
          </p>
          {state.error ? (
            <p role="alert" className="mt-3 text-sm text-danger">
              {state.error}
            </p>
          ) : null}
          <div className="mt-5 grid grid-cols-2 gap-3">
            <button
              type="button"
              autoFocus
              disabled={pending}
              onClick={() => dialog.current?.close()}
              className="h-11 rounded-md border border-line px-4 text-sm font-semibold disabled:opacity-60"
            >
              Cancel
            </button>
            <button type="submit" disabled={pending} className="h-11 rounded-md border border-danger px-4 text-sm font-semibold text-danger disabled:opacity-60">
              {pending ? "Deleting…" : "Confirm"}
            </button>
          </div>
        </form>
      </dialog>
    </>
  );
}
