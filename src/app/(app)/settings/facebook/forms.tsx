"use client";

import { useActionState, useTransition, type FormEvent } from "react";
import { Field } from "@/components/field";
import { choosePageAction, saveAppAction, saveFormChoicesAction, setLeadStageAction, type FacebookFormState } from "./actions";
import type { FormToTeach } from "@/lib/facebook-leads";

type Action = (previous: FacebookFormState, form: FormData) => Promise<FacebookFormState>;

/** Submits by hand so a refused save keeps what was typed and chosen. */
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

function Outcome({ state, saved }: { state: FacebookFormState; saved: string }) {
  if (state.error) {
    return (
      <p role="alert" className="text-sm text-danger">
        {state.error}
      </p>
    );
  }
  return state.saved ? (
    <p role="status" className="text-sm text-accent">
      {saved}
    </p>
  ) : null;
}

const primary = "h-10 rounded-md bg-accent px-4 text-sm font-semibold text-on-accent disabled:opacity-60";
const secondary = "h-10 rounded-md border border-line px-4 text-sm font-semibold disabled:opacity-60";

/** The Meta app's own ID and secret, entered once. */
export function AppForm({ appId, configId, saved }: { appId: string; configId: string; saved: boolean }) {
  const { state, pending, onSubmit } = useKeptForm(saveAppAction);
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <Field label="App ID" name="appId" defaultValue={appId} inputMode="numeric" required autoComplete="off" hint="The long number at the top of your Meta app." />
      <Field
        label="App secret"
        name="appSecret"
        type="password"
        required={!saved}
        autoComplete="off"
        hint={saved ? "Saved. Leave blank to keep it." : "From your Meta app, under App settings, Basic. It is stored in your database and never shown again."}
      />
      <Field label="Configuration ID (optional)" name="configId" defaultValue={configId} inputMode="numeric" autoComplete="off" hint="Only if your Meta app uses a Facebook Login for Business configuration." />
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={saved ? secondary : primary}>
          {pending ? "Saving…" : "Save"}
        </button>
        <Outcome state={state} saved="Saved." />
      </div>
    </form>
  );
}

/** Shown when Facebook shared more than one Page: pick the one to connect. */
export function PagePicker({ pages }: { pages: { id: string; name: string }[] }) {
  const { state, pending, onSubmit } = useKeptForm(choosePageAction);
  return (
    <div className="flex flex-col gap-3">
      <p className="text-sm font-medium">Which Page do your lead ads run on?</p>
      {pages.map((page) => (
        <form key={page.id} onSubmit={onSubmit}>
          <input type="hidden" name="pageId" value={page.id} />
          <button type="submit" disabled={pending} className={`${secondary} w-full text-left`}>
            {page.name}
          </button>
        </form>
      ))}
      <Outcome state={state} saved="Connected. New leads will arrive here on their own." />
    </div>
  );
}

/** Where a new lead's opportunity is placed. */
export function StageForm({ stage, stages }: { stage: string; stages: { value: string; label: string }[] }) {
  const { state, pending, onSubmit } = useKeptForm(setLeadStageAction);
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-3">
      <label htmlFor="stage" className="flex flex-col gap-1.5 text-sm font-medium">
        Put new leads on
        <select
          id="stage"
          name="stage"
          defaultValue={stage}
          className="h-10 rounded-md border border-line bg-background px-3 text-base font-normal outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25"
        >
          <option value="">Contacts only, no opportunity</option>
          {stages.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <span className="text-xs font-normal text-muted">Each new lead also gets an opportunity on this pipeline stage.</span>
      </label>
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={secondary}>
          {pending ? "Saving…" : "Save"}
        </button>
        <Outcome state={state} saved="Saved." />
      </div>
    </form>
  );
}

/**
 * Facebook sends a tapped choice as a code ("o0" is the first choice). When
 * Meta will not share the form, the choices are typed here once per form.
 */
export function FormChoicesForm({ form }: { form: FormToTeach }) {
  const { state, pending, onSubmit } = useKeptForm(saveFormChoicesAction);
  const box =
    "rounded-md border border-line bg-background px-3 py-2 text-base font-normal outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <input type="hidden" name="formId" value={form.formId} />
      <p className="text-sm text-muted">
        Form {form.formId}, {form.leads} {form.leads === 1 ? "lead" : "leads"}. For each question, type its choices one per line, in the
        order the form shows them.
      </p>
      {form.questions.map((question, index) => (
        <fieldset key={question.key} className="flex flex-col gap-2">
          <input type="hidden" name={`q${index}_key`} value={question.key} />
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Question
            <input name={`q${index}_label`} defaultValue={question.label} className={`h-10 ${box}`} />
          </label>
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            Choices, first to last
            <textarea name={`q${index}_choices`} defaultValue={question.choices.join("\n")} rows={4} className={box} />
            <span className="text-xs font-normal text-muted">Codes received so far: {question.seen.join(", ")}</span>
          </label>
        </fieldset>
      ))}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={primary}>
          {pending ? "Saving…" : "Save choices"}
        </button>
        <Outcome state={state} saved="Saved. Those leads now show the real answers." />
      </div>
    </form>
  );
}
