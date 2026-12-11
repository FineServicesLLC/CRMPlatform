"use client";

import { useActionState, useRef, useState, useTransition, type FormEvent } from "react";
import { sendAction, suggestAction, type ComposerState } from "./actions";

export type Mode = "sms" | "email" | "comment";

type Props = {
  conversationId: string;
  /** What this box sends. Each tab of a thread has its own. */
  mode: Mode;
  /** Why it cannot be used right now, when it cannot. */
  blocked?: string;
  /** The agent that can draft a reply here, when one is ready. */
  agent?: string;
};

const SMS_LIMIT = 1600;
const fieldClass =
  "w-full rounded-md border border-line bg-background px-3 py-2 text-sm outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";

/** The box under a thread: a text, an email, or a note only the team sees. */
export function Composer({ conversationId, mode, blocked, agent }: Props) {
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
      <Body
        key={state.sent ?? 0}
        conversationId={conversationId}
        mode={mode}
        blocked={Boolean(blocked)}
        error={state.error}
        pending={pending}
        agent={mode === "comment" ? undefined : agent}
      />
    </form>
  );
}

type BodyProps = { conversationId: string; mode: Mode; blocked: boolean; error?: string; pending: boolean; agent?: string };

function Body({ conversationId, mode, blocked, error, pending, agent }: BodyProps) {
  const [length, setLength] = useState(0);
  const [drafting, startDraft] = useTransition();
  const [draftError, setDraftError] = useState<string>();
  const box = useRef<HTMLTextAreaElement>(null);
  // The draft lands in the box for the person to read and change. It is never sent from here.
  const suggest = () =>
    startDraft(async () => {
      setDraftError(undefined);
      const result = await suggestAction(conversationId, mode);
      if ("error" in result) return setDraftError(result.error);
      if (!box.current) return;
      box.current.value = result.text;
      setLength(result.text.length);
      box.current.focus();
    });
  const shownError = error ?? draftError;
  return (
    <>
      {mode === "email" ? (
        <input name="subject" placeholder="Subject" aria-label="Subject" maxLength={300} disabled={blocked} className={`${fieldClass} mb-2 h-9 py-0 disabled:opacity-60`} />
      ) : null}
      <textarea
        ref={box}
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
        {shownError ? (
          <p role="alert" className="min-w-0 flex-1 text-sm text-danger">
            {shownError}
          </p>
        ) : (
          <p className="min-w-0 flex-1 text-xs text-muted">
            {mode === "sms" && length > 0 ? `${length} of ${SMS_LIMIT} characters` : mode === "comment" ? "The customer never sees team notes." : ""}
          </p>
        )}
        {agent && !blocked ? (
          <button
            type="button"
            onClick={suggest}
            disabled={drafting || pending}
            title={`${agent} writes a draft for you to read. Nothing is sent.`}
            className="h-9 shrink-0 rounded-md border border-line px-3 text-sm font-medium hover:border-accent hover:text-accent disabled:opacity-60"
          >
            {drafting ? "Writing…" : "Suggest a reply"}
          </button>
        ) : null}
        <button
          type="submit"
          disabled={pending || blocked}
          className="h-9 shrink-0 rounded-md bg-accent px-4 text-sm font-semibold text-on-accent disabled:opacity-60"
        >
          {pending ? "Sending…" : mode === "comment" ? "Add note" : mode === "email" ? "Send email" : "Send text"}
        </button>
      </div>
    </>
  );
}
