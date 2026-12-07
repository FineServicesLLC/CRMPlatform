"use client";

import { useActionState, useState, useTransition, type FormEvent } from "react";
import { logPhoneTextAction, sendAction, type ComposerState } from "./actions";

export type Mode = "sms" | "email" | "comment";

type Props = {
  conversationId: string;
  /** What this box sends. Each tab of a thread has its own. */
  mode: Mode;
  /** Why it cannot be used right now, when it cannot. */
  blocked?: string;
};

const SMS_LIMIT = 1600;
const fieldClass =
  "w-full rounded-md border border-line bg-background px-3 py-2 text-sm outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";

/** The box under a thread: a text, an email, or a note only the team sees. */
export function Composer({ conversationId, mode, blocked }: Props) {
  const [state, formAction, pending] = useActionState<ComposerState, FormData>(sendAction, {});
  const [, startTransition] = useTransition();
  // Submitted by hand so a refused message keeps what was written. The box is
  // cleared (by re-making it) only after the message really went.
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => formAction(data));
  };

  return (
    <form onSubmit={onSubmit} className="border-t border-line bg-background p-3">
      <input type="hidden" name="id" value={conversationId} />
      <input type="hidden" name="mode" value={mode} />
      {blocked ? <p className="mb-2 rounded-md bg-surface px-3 py-2 text-sm text-muted">{blocked}</p> : null}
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
        aria-label={mode === "comment" ? "Team note" : "Message"}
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
            {mode === "sms" && length > 0 ? `${length} of ${SMS_LIMIT} characters` : mode === "comment" ? "The customer never sees team notes." : ""}
          </p>
        )}
        <button
          type="submit"
          disabled={pending || blocked}
          className="h-9 shrink-0 rounded-md bg-accent px-4 text-sm font-semibold text-white disabled:opacity-60"
        >
          {pending ? "Sending…" : mode === "comment" ? "Add note" : mode === "email" ? "Send email" : "Send text"}
        </button>
      </div>
    </>
  );
}

/**
 * Shown on the Text tab when no texting service is connected: write the text
 * here, and the button hands it to the phone's own texting app with the
 * number filled in. A copy is kept in the thread.
 */
export function PhoneText({ conversationId, phone, admin }: { conversationId: string; phone: string; admin: boolean }) {
  const [body, setBody] = useState("");
  const [error, setError] = useState("");
  const [, startTransition] = useTransition();
  const draft = body.trim();
  // "?&body=" is the one spelling both iPhone and Android accept.
  const href = `sms:${phone}${draft ? `?&body=${encodeURIComponent(draft)}` : ""}`;

  // The link itself opens the texting app; this only keeps the record, so a
  // slow connection can never stop the text from opening.
  const onClick = () => {
    setError("");
    startTransition(async () => {
      const result = await logPhoneTextAction(conversationId, draft);
      if (result.error) setError(result.error);
      else setBody("");
    });
  };

  return (
    <div className="border-t border-line bg-background p-3">
      <textarea
        rows={3}
        value={body}
        maxLength={SMS_LIMIT}
        onChange={(event) => setBody(event.target.value)}
        aria-label="Message"
        placeholder="Write a text"
        className={`${fieldClass} resize-y`}
      />
      <a
        href={href}
        onClick={onClick}
        className="mt-2 flex h-12 w-full items-center justify-center rounded-md bg-accent px-4 text-base font-semibold text-white"
      >
        Text from my phone
      </a>
      {error ? (
        <p role="alert" className="mt-2 text-sm text-danger">
          {error}
        </p>
      ) : null}
      <p className="mt-2 text-xs text-muted">
        Opens your phone&rsquo;s texting app with this message ready to send from your own number. A copy is kept here; replies
        come to your phone.
        {admin ? " To text and get replies inside the app, connect Quo in Settings." : ""}
      </p>
    </div>
  );
}
