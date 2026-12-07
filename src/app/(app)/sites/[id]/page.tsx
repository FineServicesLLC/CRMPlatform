import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { db } from "@/lib/db";
import { formatDateTime } from "@/lib/format";
import { getForm, listSubmissions, QUESTION_TYPES } from "@/lib/forms";
import { requireUser } from "@/lib/session";
import { stageChoices } from "@/lib/workflows";
import { addQuestionAction, deleteFormAction, removeQuestionAction, updateFormAction } from "../actions";
import { CopyLink } from "../copy-link";

export const metadata: Metadata = { title: "Form" };

export default function FormPage({ params }: PageProps<"/sites/[id]">) {
  return (
    <>
      <header className="flex items-center gap-3 border-b border-line bg-background px-6 py-3">
        <Link href="/sites" className="text-sm text-muted hover:text-foreground">
          ‹ Sites
        </Link>
        <h1 className="text-lg font-semibold">Form</h1>
      </header>
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
          <Editor params={params} />
        </Suspense>
      </div>
    </>
  );
}

const card = "rounded-lg border border-line bg-background";
const inputClass =
  "h-10 w-full min-w-0 rounded-md border border-line bg-background px-3 text-sm text-foreground outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";
const labelClass = "flex min-w-0 flex-col gap-1 text-xs text-muted";

async function Editor({ params }: Pick<PageProps<"/sites/[id]">, "params">) {
  const user = await requireUser();
  const { id } = await params;
  const actor = { userId: user.userId, locationId: user.locationId };
  const form = await getForm(db(), actor, id);
  if (!form) notFound();
  const [stages, submissions] = await Promise.all([stageChoices(db(), actor), listSubmissions(db(), actor, id)]);
  const admin = user.role === "admin";

  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_24rem]">
      <div className="flex min-w-0 flex-col gap-4">
        <section className={`${card} p-4`}>
          <h2 className="break-words text-base font-semibold">{form.name}</h2>
          <p className="mb-2 text-xs text-muted">
            {form.isActive
              ? "On. Share this link anywhere: an ad, a text, your website, a QR code."
              : "Off: the link shows nothing until you switch the form back on."}
          </p>
          <CopyLink path={`/f/${form.slug}`} />
        </section>

        <section className={card} aria-label="Questions">
          <h2 className="border-b border-line px-4 py-3 text-sm font-semibold">What it asks</h2>
          <ul className="divide-y divide-line text-sm">
            {["First name (always asked)", "Last name", "Phone", "Email (phone or email is needed)"].map((label) => (
              <li key={label} className="px-4 py-3 text-muted">
                {label}
              </li>
            ))}
            {form.questions.map((question) => (
              <li key={question.key} className="flex items-start gap-3 px-4 py-3">
                <span className="min-w-0 flex-1 break-words">
                  {question.label}
                  <span className="block text-xs text-muted">
                    {QUESTION_TYPES[question.type]}
                    {question.options.length ? `: ${question.options.join(", ")}` : ""}
                    {question.required ? " · must answer" : ""}
                  </span>
                </span>
                {admin ? (
                  <form action={removeQuestionAction}>
                    <input type="hidden" name="id" value={form.id} />
                    <input type="hidden" name="key" value={question.key} />
                    <button type="submit" className="text-xs text-muted hover:text-danger">
                      Remove
                    </button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
          {admin ? (
            <div className="border-t border-line p-4">
              <h3 className="mb-3 text-xs font-semibold text-muted">Add a question</h3>
              <ActionForm action={addQuestionAction} submitLabel="Add question" className="grid grid-cols-1 items-end gap-3 md:grid-cols-2">
                <input type="hidden" name="id" value={form.id} />
                <label className={labelClass}>
                  Question
                  <input name="label" placeholder="What room is it?" autoComplete="off" className={inputClass} />
                </label>
                <label className={labelClass}>
                  Kind of answer
                  <select name="type" defaultValue="text" className={inputClass}>
                    {Object.entries(QUESTION_TYPES).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={labelClass}>
                  Choices, for &quot;Pick one&quot; (separate with commas)
                  <input name="options" placeholder="Garage, Basement, Patio" autoComplete="off" className={inputClass} />
                </label>
                <label className="flex h-10 items-center gap-2 text-sm">
                  <input type="checkbox" name="required" /> Must answer
                </label>
              </ActionForm>
            </div>
          ) : null}
        </section>

        <section className={card} aria-label="Answers">
          <h2 className="border-b border-line px-4 py-3 text-sm font-semibold">Answers</h2>
          {submissions.length ? (
            <ul className="divide-y divide-line">
              {submissions.map((submission) => (
                <li key={submission.id} className="p-4 text-sm">
                  <div className="flex flex-wrap items-center gap-x-3">
                    {submission.contactId ? (
                      <Link href={`/contacts/${submission.contactId}`} className="font-medium text-accent hover:underline">
                        {submission.contactName ?? submission.answers.Name ?? "Contact"}
                      </Link>
                    ) : (
                      <span className="font-medium">{submission.answers.Name ?? "Contact removed"}</span>
                    )}
                    <span className="text-xs text-muted">{formatDateTime(submission.dateAdded, user.timezone)}</span>
                  </div>
                  <dl className="mt-1 text-xs text-muted">
                    {Object.entries(submission.answers)
                      .filter(([label]) => label !== "Name")
                      .map(([label, answer]) => (
                        <div key={label} className="break-words">
                          <dt className="inline font-medium">{label}: </dt>
                          <dd className="inline">{answer}</dd>
                        </div>
                      ))}
                  </dl>
                </li>
              ))}
            </ul>
          ) : (
            <p className="p-6 text-center text-sm text-muted">Nobody has filled it in yet.</p>
          )}
        </section>
      </div>

      {admin ? (
        <section className={`${card} p-5`} aria-label="Settings">
          <h2 className="mb-4 text-base font-semibold">Settings</h2>
          <ActionForm action={updateFormAction} submitLabel="Save" className="flex flex-col gap-3">
            <input type="hidden" name="id" value={form.id} />
            <label className={labelClass}>
              Name (only you see this)
              <input name="name" defaultValue={form.name} autoComplete="off" className={inputClass} />
            </label>
            <label className={labelClass}>
              Headline on the form
              <input name="headline" defaultValue={form.headline ?? ""} autoComplete="off" className={inputClass} />
            </label>
            <label className={labelClass}>
              Short line under the headline
              <textarea name="intro" rows={2} defaultValue={form.intro ?? ""} className={`${inputClass} h-auto py-2`} />
            </label>
            <label className={labelClass}>
              Button
              <input name="submitLabel" defaultValue={form.submitLabel} autoComplete="off" className={inputClass} />
            </label>
            <label className={labelClass}>
              What they see after sending
              <textarea name="thanks" rows={2} defaultValue={form.thanks} className={`${inputClass} h-auto py-2`} />
            </label>
            <label className={labelClass}>
              Tag to add to the contact (optional)
              <input name="tag" defaultValue={form.tag ?? ""} autoComplete="off" className={inputClass} />
            </label>
            <label className={labelClass}>
              Open an opportunity in
              <select name="stageId" defaultValue={form.stageId ?? ""} className={inputClass}>
                <option value="">Do not open one</option>
                {stages.map((stage) => (
                  <option key={stage.id} value={stage.id}>
                    {stage.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" name="isActive" defaultChecked={form.isActive} /> Form is on
            </label>
          </ActionForm>
          <details className="mt-4 border-t border-line pt-4 text-sm">
            <summary className="cursor-pointer text-muted">Delete this form</summary>
            <form action={deleteFormAction} className="mt-3">
              <input type="hidden" name="id" value={form.id} />
              <p className="mb-3 text-muted">The form, its link and its list of answers are removed. The contacts it made stay.</p>
              <button type="submit" className="h-9 rounded-md border border-danger px-3 text-sm font-medium text-danger">
                Delete form
              </button>
            </form>
          </details>
        </section>
      ) : null}
    </div>
  );
}
