"use client";

import { useActionState, useEffect } from "react";
import type { Question } from "@/lib/forms";
import { submitFormAction } from "../../f/[slug]/actions";

const inputClass =
  "h-12 w-full rounded-xl border border-neutral-300 bg-white px-3 text-base text-neutral-900 outline-none focus-visible:border-neutral-900 focus-visible:ring-2 focus-visible:ring-neutral-900/15";
const labelClass = "flex flex-col gap-1.5 text-sm font-semibold text-neutral-800";

type Pixel = (...args: unknown[]) => void;

/** The quote form inside a landing page. Answers go through the same checks as any form link. */
export function PageForm({
  formSlug,
  pageSlug,
  questions,
  submitLabel,
  accent,
  onAccent,
  tracking,
}: {
  formSlug: string;
  pageSlug: string;
  questions: Question[];
  submitLabel: string;
  accent: string;
  onAccent: string;
  /** Which ad sent them, when the link says so. */
  tracking: Record<string, string>;
}) {
  const [state, action, pending] = useActionState(submitFormAction, {});
  // Tells the Facebook Pixel (when the page has one) that a lead came in.
  useEffect(() => {
    if (!state.thanks) return;
    const fbq = (window as unknown as { fbq?: Pixel }).fbq;
    fbq?.("track", "Lead");
  }, [state.thanks]);

  if (state.thanks) {
    return (
      <div role="status" className="rounded-2xl p-6 text-center" style={{ background: accent, color: onAccent }}>
        <p className="text-2xl font-black">You&apos;re all set.</p>
        <p className="mt-2 text-base font-medium">{state.thanks}</p>
      </div>
    );
  }
  return (
    <form action={action} className="flex flex-col gap-4">
      <input type="hidden" name="slug" value={formSlug} />
      <input type="hidden" name="via" value={pageSlug} />
      {Object.entries(tracking).map(([key, value]) => (
        <input key={key} type="hidden" name={key} value={value} />
      ))}
      {/* Left empty by people; robots fill it in and are dropped. */}
      <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>
          Website
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      {questions.map((question) => (
        <label key={question.key} className={labelClass}>
          <span>
            {question.label}
            {question.required ? null : <span className="font-normal text-neutral-500"> (optional)</span>}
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
            <textarea name={question.key} required={question.required} rows={3} className={`${inputClass} h-auto py-2`} />
          ) : (
            <input
              name={question.key}
              required={question.required}
              autoComplete={/zip/i.test(question.label) ? "postal-code" : "off"}
              inputMode={/zip/i.test(question.label) ? "numeric" : undefined}
              className={inputClass}
            />
          )}
        </label>
      ))}
      <div className="grid grid-cols-2 gap-3">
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
        Mobile phone
        <input name="phone" type="tel" inputMode="tel" required autoComplete="tel" className={inputClass} />
      </label>
      <label className={labelClass}>
        <span>
          Email <span className="font-normal text-neutral-500">(optional)</span>
        </span>
        <input name="email" type="email" autoComplete="email" className={inputClass} />
      </label>
      <label className="flex items-start gap-2.5 text-sm text-neutral-700">
        <input type="checkbox" name="textOk" className="mt-1 h-4 w-4" />
        <span>It&apos;s OK to text me about my quote. Message and data rates may apply. Reply STOP to opt out.</span>
      </label>
      {state.error ? (
        <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm font-medium text-red-700">
          {state.error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={pending}
        className="h-14 rounded-xl text-lg font-extrabold shadow-lg transition-transform active:scale-[0.98] disabled:opacity-60"
        style={{ background: accent, color: onAccent }}
      >
        {pending ? "Sending…" : submitLabel}
      </button>
    </form>
  );
}
