"use client";

import { useActionState } from "react";
import type { Question } from "@/lib/forms";
import { submitFormAction } from "./actions";

const inputClass =
  "h-12 w-full rounded-md border border-line bg-background px-3 text-base text-foreground outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";
const labelClass = "flex flex-col gap-1 text-sm font-medium";

export function LeadForm({ slug, questions, submitLabel }: { slug: string; questions: Question[]; submitLabel: string }) {
  const [state, action, pending] = useActionState(submitFormAction, {});
  if (state.thanks) {
    return (
      <p role="status" className="rounded-lg border border-accent bg-accent/10 p-5 text-base font-medium">
        {state.thanks}
      </p>
    );
  }
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="slug" value={slug} />
      {/* Left empty by people; robots fill it in and are dropped. */}
      <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>
          Website
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <label className={labelClass}>
          First name
          <input name="firstName" required autoComplete="given-name" className={inputClass} />
        </label>
        <label className={labelClass}>
          Last name
          <input name="lastName" autoComplete="family-name" className={inputClass} />
        </label>
      </div>
      <label className={labelClass}>
        Phone
        <input name="phone" type="tel" inputMode="tel" autoComplete="tel" className={inputClass} />
      </label>
      <label className={labelClass}>
        Email
        <input name="email" type="email" autoComplete="email" className={inputClass} />
      </label>
      {questions.map((question) => (
        <label key={question.key} className={labelClass}>
          <span>
            {question.label}
            {question.required ? null : <span className="font-normal text-muted"> (optional)</span>}
          </span>
          {question.type === "select" ? (
            <select name={question.key} required={question.required} defaultValue="" className={inputClass}>
              <option value="" disabled={question.required}>
                Pick one
              </option>
              {question.options.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          ) : question.type === "textarea" ? (
            <textarea name={question.key} required={question.required} rows={4} className={`${inputClass} h-auto py-2`} />
          ) : (
            <input name={question.key} required={question.required} autoComplete="off" className={inputClass} />
          )}
        </label>
      ))}
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="textOk" className="mt-1" />
        <span>It&apos;s OK to text me about my request. Message and data rates may apply. Reply STOP to opt out.</span>
      </label>
      {state.error ? (
        <p role="alert" className="rounded-md bg-danger/10 p-3 text-sm font-medium text-danger">
          {state.error}
        </p>
      ) : null}
      <button type="submit" disabled={pending} className="h-12 rounded-md bg-accent px-5 text-base font-semibold text-on-accent disabled:opacity-60">
        {pending ? "Sending…" : submitLabel}
      </button>
    </form>
  );
}
