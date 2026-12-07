"use client";

import { useActionState } from "react";
import { answerEstimateAction } from "./actions";

export function AnswerForm({ slug, business }: { slug: string; business: string }) {
  const [state, action, pending] = useActionState(answerEstimateAction, {});
  if (state.answer) {
    return (
      <p className="rounded-lg border border-line bg-surface p-4 text-base">
        {state.answer === "accepted"
          ? `Thank you! ${business} has been told you accepted and will be in touch to schedule.`
          : `Thanks for letting us know. ${business} has been told.`}
      </p>
    );
  }
  return (
    <form action={action} className="flex flex-wrap items-center gap-3">
      <input type="hidden" name="slug" value={slug} />
      <button
        type="submit"
        name="answer"
        value="accepted"
        disabled={pending}
        className="h-12 rounded-md bg-accent px-6 text-base font-semibold text-white disabled:opacity-60"
      >
        Accept estimate
      </button>
      <button type="submit" name="answer" value="declined" disabled={pending} className="h-12 rounded-md border border-line px-4 text-sm text-muted disabled:opacity-60">
        No thanks
      </button>
      {state.error ? (
        <p role="alert" className="w-full text-sm text-danger">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
