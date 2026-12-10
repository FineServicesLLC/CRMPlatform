"use client";

import { useActionState, useTransition, type FormEvent } from "react";
import { Field } from "@/components/field";
import { chooseQuoNumberAction, saveEmailAction, saveQuoKeyAction, testEmailAction, type ServiceFormState } from "./actions";

type Action = (previous: ServiceFormState, form: FormData) => Promise<ServiceFormState>;

/** Submits by hand so a refused save keeps what was typed. */
function useKeptForm(action: Action) {
  const [state, run, pending] = useActionState(action, {});
  const [, startTransition] = useTransition();
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => run(data));
  };
  return { state, pending, onSubmit };
}

function Outcome({ state }: { state: ServiceFormState }) {
  if (state.error) {
    return (
      <p role="alert" className="text-sm text-danger">
        {state.error}
      </p>
    );
  }
  return state.saved ? (
    <p role="status" className="text-sm text-accent">
      {state.saved}
    </p>
  ) : null;
}

const primary = "h-10 rounded-md bg-accent px-4 text-sm font-semibold text-on-accent disabled:opacity-60";
const secondary = "h-10 rounded-md border border-line px-4 text-sm font-semibold disabled:opacity-60";

export function QuoKeyForm({ saved }: { saved: boolean }) {
  const { state, pending, onSubmit } = useKeptForm(saveQuoKeyAction);
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <Field
        label="Quo API key"
        name="apiKey"
        type="password"
        required
        autoComplete="off"
        hint={
          saved
            ? "A key is saved. Paste a new one only to replace it."
            : "In Quo: Settings, then API. It is stored in your database and never shown again."
        }
      />
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={saved ? secondary : primary}>
          {pending ? "Checking with Quo…" : saved ? "Replace key" : "Connect Quo"}
        </button>
        <Outcome state={state} />
      </div>
    </form>
  );
}

export function QuoNumberPicker({ numbers }: { numbers: { id: string; number: string; name: string }[] }) {
  const { state, pending, onSubmit } = useKeptForm(chooseQuoNumberAction);
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Which number should texts come from?
        <select name="numberId" required className="h-10 rounded-md border border-line bg-background px-3 text-base font-normal">
          {numbers.map((item) => (
            <option key={item.id} value={item.id}>
              {item.number}
              {item.name ? ` (${item.name})` : ""}
            </option>
          ))}
        </select>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={primary}>
          {pending ? "Connecting…" : "Use this number"}
        </button>
        <Outcome state={state} />
      </div>
    </form>
  );
}

export function EmailForm({ saved, from, replyTo }: { saved: boolean; from: string; replyTo: string }) {
  const { state, pending, onSubmit } = useKeptForm(saveEmailAction);
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <Field
        label="Resend API key"
        name="apiKey"
        type="password"
        required={!saved}
        autoComplete="off"
        hint={saved ? "Saved. Leave blank to keep it." : "In Resend: API Keys, then Create API key. It is stored in your database and never shown again."}
      />
      <Field
        label="Send emails from"
        name="from"
        defaultValue={from}
        required
        autoComplete="off"
        placeholder="Your Business <office@yourbusiness.com>"
        hint="Must be on a domain you have verified in Resend."
      />
      <Field
        label="Replies go to (optional)"
        name="replyTo"
        type="email"
        defaultValue={replyTo}
        autoComplete="off"
        hint="When a customer hits reply, it lands in this mailbox."
      />
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={saved ? secondary : primary}>
          {pending ? "Saving…" : "Save"}
        </button>
        <Outcome state={state} />
      </div>
    </form>
  );
}

export function TestEmailButton() {
  const { state, pending, onSubmit } = useKeptForm(testEmailAction);
  return (
    <form onSubmit={onSubmit} className="flex flex-wrap items-center gap-3">
      <button type="submit" disabled={pending} className={secondary}>
        {pending ? "Sending…" : "Send me a test email"}
      </button>
      <Outcome state={state} />
    </form>
  );
}
