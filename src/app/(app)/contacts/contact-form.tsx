"use client";

import { useActionState, useTransition, type FormEvent } from "react";
import { Field } from "@/components/field";
import type { ContactInput } from "@/lib/contacts";
import type { ContactFormState } from "./actions";

type Props = {
  action: (previous: ContactFormState, form: FormData) => Promise<ContactFormState>;
  contactId?: string;
  initial?: ContactInput;
  submitLabel: string;
};

export function ContactForm({ action, contactId, initial, submitLabel }: Props) {
  const [state, formAction, pending] = useActionState(action, {});
  // Submitting by hand keeps what was typed when the save is refused
  // (the browser's own form reset would wipe selects and tick boxes).
  const [, startTransition] = useTransition();
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => formAction(data));
  };

  const values = state.values ?? initial ?? {};
  return (
    <form action={formAction} onSubmit={onSubmit} className="flex flex-col gap-4">
      {contactId ? <input type="hidden" name="id" value={contactId} /> : null}
      <Field label="First name" name="firstName" autoComplete="off" defaultValue={values.firstName} />
      <Field label="Last name" name="lastName" autoComplete="off" defaultValue={values.lastName} />
      <Field label="Email" name="email" type="email" autoComplete="off" defaultValue={values.email} />
      <Field label="Phone" name="phone" type="tel" autoComplete="off" defaultValue={values.phone} />
      <Field label="Business name" name="companyName" autoComplete="off" defaultValue={values.companyName} />
      <Field label="Contact type" name="type" autoComplete="off" defaultValue={values.type ?? "lead"} />
      <Field label="Contact source" name="source" autoComplete="off" defaultValue={values.source} />
      <Field label="Date of birth" name="dateOfBirth" type="date" defaultValue={values.dateOfBirth} />
      <Field label="Street address" name="address1" autoComplete="off" defaultValue={values.address1} />
      <Field label="City" name="city" autoComplete="off" defaultValue={values.city} />
      <Field label="State" name="state" autoComplete="off" defaultValue={values.state} />
      <Field label="Postal code" name="postalCode" autoComplete="off" defaultValue={values.postalCode} />
      <Field label="Country" name="country" autoComplete="off" defaultValue={values.country} />
      <Field label="Website" name="website" autoComplete="off" defaultValue={values.website} />
      <Field label="Time zone" name="timezone" autoComplete="off" defaultValue={values.timezone} />
      <div className="sticky bottom-0 -mx-1 flex items-center gap-3 bg-background px-1 py-3">
        <button
          type="submit"
          disabled={pending}
          className="h-10 rounded-md bg-accent px-4 text-sm font-semibold text-on-accent disabled:opacity-60"
        >
          {pending ? "Saving…" : submitLabel}
        </button>
        {state.error ? (
          <p role="alert" className="text-sm text-danger">
            {state.error}
          </p>
        ) : state.saved ? (
          <p role="status" className="text-sm text-muted">
            Saved
          </p>
        ) : null}
      </div>
    </form>
  );
}
