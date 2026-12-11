"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Field } from "@/components/field";
import { ROLES, type Role } from "@/lib/team-shared";
import { inviteAction, type InviteState } from "../actions";
import { ShareLink } from "../share-link";

export function InviteForm({ businessName }: { businessName: string }) {
  const [state, action, pending] = useActionState<InviteState, FormData>(inviteAction, {});

  if (state.link || state.returning) {
    return (
      <section className="flex max-w-xl flex-col gap-4 rounded-lg bg-background p-5 md:border md:border-line">
        <div>
          <h2 className="text-lg font-semibold">{state.name} is on the team</h2>
          <p className={state.link ? "mt-1 text-sm text-muted" : "hidden"}>
            Send them this link so they can set up their sign-in. It opens {businessName} and nothing else.
          </p>
        </div>
        {state.link ? (
          <ShareLink link={state.link} name={state.name ?? ""} email={state.email ?? ""} businessName={businessName} />
        ) : (
          <p className="text-sm">They already have a sign-in from before, so they can sign in as usual with {state.email}.</p>
        )}
        <Link href="/settings/team" className="w-fit text-sm font-semibold text-accent">
          Done
        </Link>
      </section>
    );
  }

  const chosen = (state.role as Role) || "user";
  return (
    <form action={action} className="flex max-w-xl flex-col gap-4 rounded-lg bg-background p-5 md:border md:border-line">
      <Field label="Name" name="name" required maxLength={120} autoComplete="off" defaultValue={state.name} />
      <Field
        label="Email"
        name="email"
        type="email"
        required
        autoComplete="off"
        defaultValue={state.email}
        hint="The email they will sign in with. Use their Google or Apple email if they want to sign in that way."
      />
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1.5 text-sm font-medium">What can they do?</legend>
        {(Object.keys(ROLES) as Role[]).reverse().map((role) => (
          <label
            key={role}
            className="flex cursor-pointer items-start gap-3 rounded-md border border-line p-3 has-[:checked]:border-accent has-[:checked]:bg-accent/10"
          >
            <input type="radio" name="role" value={role} defaultChecked={role === chosen} className="mt-1 accent-[var(--accent)]" />
            <span>
              <span className="block text-sm font-semibold">{ROLES[role].label}</span>
              <span className="block text-sm text-muted">{ROLES[role].detail}</span>
            </span>
          </label>
        ))}
      </fieldset>
      {state.error ? (
        <p role="alert" className="text-sm text-danger">
          {state.error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={pending}
        className="min-h-11 rounded-md bg-accent px-4 text-sm font-semibold text-on-accent transition-transform active:scale-[0.98] disabled:opacity-60"
      >
        {pending ? "Adding…" : "Add and get invite link"}
      </button>
    </form>
  );
}
