"use client";

import { useActionState } from "react";
import { Field } from "@/components/field";
import type { Business } from "@/lib/business";
import { saveBusinessAction } from "./actions";

export function BusinessForm({ business, timeZones, canEdit }: { business: Business; timeZones: string[]; canEdit: boolean }) {
  const [state, action, pending] = useActionState(saveBusinessAction, {});
  return (
    <form action={action} className="flex flex-col gap-4">
      <fieldset disabled={!canEdit} className="flex flex-col gap-4">
        <Field label="Business name" name="name" defaultValue={business.name} autoComplete="organization" required maxLength={120} />
        <Field label="Email" name="email" type="email" defaultValue={business.email} autoComplete="email" hint="Optional. Where customers can reach the business." />
        <Field label="Phone" name="phone" type="tel" defaultValue={business.phone} autoComplete="tel" />
        <Field label="Website" name="website" type="url" defaultValue={business.website} placeholder="https://" autoComplete="url" />
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Time zone
          <select
            name="timezone"
            defaultValue={business.timezone}
            className="h-10 rounded-md border border-line bg-background px-3 text-base font-normal outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25"
          >
            {timeZones.map((zone) => (
              <option key={zone} value={zone}>
                {zone.replaceAll("_", " ")}
              </option>
            ))}
          </select>
          <span className="text-xs font-normal text-muted">Used for due dates, reports and reminders.</span>
        </label>
      </fieldset>
      {canEdit ? (
        <div className="flex items-center gap-3">
          <button type="submit" disabled={pending} className="h-10 rounded-md bg-accent px-4 text-sm font-semibold text-on-accent disabled:opacity-60">
            {pending ? "Saving…" : "Save"}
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
      ) : (
        <p className="text-sm text-muted">Only an admin can change these.</p>
      )}
    </form>
  );
}
