"use client";

import { useActionState, useState, type ReactNode } from "react";
import type { ActionFormState } from "@/components/action-form";
import { removeReviewLinkAction, saveListingAction, saveReviewLinkAction, saveWordingAction } from "./actions";

const inputClass =
  "h-10 w-full min-w-0 rounded-md border border-line bg-background px-3 text-sm text-foreground outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";
const labelClass = "flex min-w-0 flex-col gap-1 text-xs text-muted";
const primary = "h-9 shrink-0 rounded-md bg-accent px-4 text-sm font-medium text-on-accent disabled:opacity-60";
const quiet = "h-9 shrink-0 rounded-md border border-line px-3 text-xs font-medium hover:border-accent hover:text-accent";

function Tick() {
  return (
    <span aria-hidden className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-accent text-[11px] font-bold text-on-accent">
      ✓
    </span>
  );
}

/** A form that keeps what was typed and says so once it is saved. */
function SavingForm({
  action,
  label,
  className,
  children,
  extra,
}: {
  action: (previous: ActionFormState, form: FormData) => Promise<ActionFormState>;
  label: string;
  className?: string;
  children: ReactNode;
  extra?: ReactNode;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <form action={formAction} className={className}>
      {children}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" disabled={pending} className={primary}>
          {pending ? "Saving…" : label}
        </button>
        {extra}
        {state.saved && !pending ? (
          <p role="status" className="flex items-center gap-1.5 text-sm font-medium text-accent">
            <Tick /> Saved
          </p>
        ) : null}
      </div>
      {state.error ? (
        <p role="alert" className="w-full text-sm text-danger">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}

/** Without the https:// and with the long tail cut, so it reads as a link and not as code. */
const tidy = (link: string) => {
  const short = link.replace(/^https:\/\//, "").replace(/\/$/, "");
  return short.length > 44 ? `${short.slice(0, 43)}…` : short;
};

/**
 * The review link. Once one is saved it shows as saved, with a way to try it
 * and a way to change it, and the box only comes back when asked for.
 * Re-made (by its key) whenever the saved link changes, which closes the box.
 */
export function ReviewLink({ link, admin }: { link: string | null; admin: boolean }) {
  const [editing, setEditing] = useState(false);
  if (!admin) {
    return <p className="text-sm text-muted">{link ? "An admin has set the review link." : "An admin has not added a review link yet."}</p>;
  }
  if (link && !editing) {
    return (
      <div className="rounded-md border border-line bg-surface p-3">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <Tick /> Review link saved
        </p>
        <p className="mt-1 truncate text-sm text-muted" title={link}>
          {tidy(link)}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <a href={link} target="_blank" rel="noreferrer" className={`${quiet} inline-flex items-center bg-background`}>
            Try it
          </a>
          <button type="button" onClick={() => setEditing(true)} className={`${quiet} bg-background`}>
            Change
          </button>
        </div>
      </div>
    );
  }
  return (
    <SavingForm
      action={saveReviewLinkAction}
      label={link ? "Save new link" : "Save link"}
      className="flex flex-col gap-3"
      extra={
        link ? (
          <>
            <button type="button" onClick={() => setEditing(false)} className={quiet}>
              Cancel
            </button>
            <button type="submit" formAction={removeReviewLinkAction} className={`${quiet} text-danger`}>
              Remove link
            </button>
          </>
        ) : null
      }
    >
      <label className={labelClass}>
        Your review link
        <input name="reviewLink" defaultValue={link ?? ""} placeholder="https://g.page/r/..." autoComplete="off" className={inputClass} />
        <span>
          For Google: search your business name on Google while signed in as the owner, press &quot;Ask for reviews&quot;, and copy
          the link it shows.
        </span>
      </label>
    </SavingForm>
  );
}

export function Wording({ smsBody, emailSubject, emailBody }: { smsBody: string; emailSubject: string; emailBody: string }) {
  return (
    <SavingForm action={saveWordingAction} label="Save wording" className="flex flex-col gap-3">
      <label className={labelClass}>
        The text
        <textarea name="smsBody" rows={4} maxLength={600} defaultValue={smsBody} className={`${inputClass} h-auto py-2`} />
      </label>
      <label className={labelClass}>
        Email subject
        <input name="emailSubject" defaultValue={emailSubject} autoComplete="off" className={inputClass} />
      </label>
      <label className={labelClass}>
        The email
        <textarea name="emailBody" rows={8} defaultValue={emailBody} className={`${inputClass} h-auto py-2`} />
        <span>
          Keep {"{{review_link}}"} where the link should go. {"{{contact.first_name}}"} and {"{{business.name}}"} are filled in for
          you.
        </span>
      </label>
    </SavingForm>
  );
}

export function ListingLookup({ listing }: { listing: string }) {
  return (
    <SavingForm action={saveListingAction} label="Show this one" className="mt-3 flex flex-col gap-3">
      <label className={labelClass}>
        Business name and town, the way you would search it on Google
        <input name="listing" defaultValue={listing} placeholder="Acme Floors Chicago IL" autoComplete="off" maxLength={200} className={inputClass} />
      </label>
    </SavingForm>
  );
}
