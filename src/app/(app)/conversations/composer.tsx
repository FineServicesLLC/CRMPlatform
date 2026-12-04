"use client";

import { useActionState, useState, useTransition, type FormEvent } from "react";
import { sendAction, type ComposerState } from "./actions";

type Mode = "sms" | "email" | "comment";

type Props = {
  conversationId: string;
  /** Why each channel cannot be used right now, when it cannot. */
  unavailable: { sms?: string; email?: string };
};

const MODES: { key: Mode; label: string }[] = [
  { key: "sms", label: "Text" },
  { key: "email", label: "Email" },
  { key: "comment", label: "Internal comment" },
];

const SMS_LIMIT = 1600;
const fieldClass =
  "w-full rounded-md border border-line bg-background px-3 py-2 text-sm outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";

/** The box under a thread: text, email, or a note only the team sees. */
export function Composer({ conversationId, unavailable }: Props) {
  const [state, formAction, pending] = useActionState<ComposerState, FormData>(sendAction, {});
  const [mode, setMode] = useState<Mode>(unavailable.sms ? (unavailable.email ? "comment" : "email") : "sms");
  const [, startTransition] = useTransition();
  // Submitted by hand so a refused message keeps what was written. The box is
  // cleared (by re-making it) only after the message really went.
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => formAction(data));
  };

  const blocked = mode === "comment" ? undefined : unavailable[mode];

  return (
    <form onSubmit={onSubmit} className="border-t border-line bg-background p-3">
      <input type="hidden" name="id" value={conversationId} />
      <input type="hidden" name="mode" value={mode} />
      <div role="tablist" aria-label="Kind of message" className="mb-2 flex gap-1 text-sm">
        {MODES.map((item) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={mode === item.key}
            onClick={() => setMode(item.key)}
            className={`rounded-md px-3 py-1.5 font-medium ${
              mode === item.key ? "bg-accent/10 text-accent" : "text-muted hover:text-foreground"
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>
      {blocked ? (
        <p className="mb-2 rounded-md bg-surface px-3 py-2 text-sm text-muted">{blocked}</p>
      ) : null}
      <Body key={state.sent ?? 0} mode={mode} blocked={Boolean(blocked)} error={state.error} pending={pending} />
    </form>
  );
}

function Body({ mode, blocked, error, pending }: { mode: Mode; blocked: boolean; error?: string; pending: boolean }) {
  const [length, setLength] = useState(0);
  return (
    <>
      {mode === "email" ? (
        <input name="subject" placeholder="Subject" aria-label="Subject" maxLength={300} disabled={blocked} className={`${fieldClass} mb-2 h-9 py-0 disabled:opacity-60`} />
      ) : null}
      <textarea
        name="body"
        rows={3}
        required
        disabled={blocked}
        maxLength={mode === "sms" ? SMS_LIMIT : undefined}
        onChange={(event) => setLength(event.target.value.length)}
        aria-label={mode === "comment" ? "Internal comment" : "Message"}
        placeholder={mode === "comment" ? "A note only your team sees" : mode === "email" ? "Write an email" : "Write a text"}
        className={`${fieldClass} resize-y disabled:opacity-60 ${mode === "comment" ? "bg-amber-400/10" : ""}`}
      />
      <div className="mt-2 flex items-center gap-3">
        {error ? (
          <p role="alert" className="min-w-0 flex-1 text-sm text-danger">
            {error}
          </p>
        ) : (
          <p className="min-w-0 flex-1 text-xs text-muted">
            {mode === "sms" && length > 0 ? `${length} of ${SMS_LIMIT} characters` : mode === "comment" ? "The contact never sees internal comments." : ""}
          </p>
        )}
        <button
          type="submit"
          disabled={pending || blocked}
          className="h-9 shrink-0 rounded-md bg-accent px-4 text-sm font-semibold text-white disabled:opacity-60"
        >
          {pending ? "Sending…" : mode === "comment" ? "Add comment" : "Send"}
        </button>
      </div>
    </>
  );
}
