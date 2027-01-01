"use client";

import { useActionState, useTransition, type FormEvent } from "react";
import { Field } from "@/components/field";
import { choosePageAction, leadAlertsAction, saveAppAction, setLeadStageAction, type FacebookFormState } from "./actions";

type Action = (previous: FacebookFormState, form: FormData) => Promise<FacebookFormState>;

/** Submits by hand so a refused save keeps what was typed and chosen. */
function useKeptForm(action: Action) {
  const [state, run, pending] = useActionState(action, {});
  const [, startTransition] = useTransition();
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // Passing the button pressed lets one form have two ("Save" and "Save and send a test").
    const data = new FormData(event.currentTarget, (event.nativeEvent as SubmitEvent).submitter);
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

/** Who is told when a lead lands. Goes to the business, never to the lead. */
export function AlertsForm({ phone, email }: { phone: string; email: string }) {
  const { state, pending, onSubmit } = useKeptForm(leadAlertsAction);
  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-4">
      <Field label="Text this phone" name="alertPhone" type="tel" defaultValue={phone} autoComplete="off" hint="Needs Quo connected under Texting and email. Each text uses your Quo credits." />
      <Field label="Email this address" name="alertEmail" type="email" defaultValue={email} autoComplete="off" hint="Free. Goes out from your connected mailbox." />
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={secondary}>
          {pending ? "Working…" : "Save"}
        </button>
        <button type="submit" name="test" value="1" disabled={pending} className={secondary}>
          Save and send a test
        </button>
        <Outcome state={state} saved="Done." />
      </div>
    </form>
  );
}
