"use client";

import { useActionState, useState } from "react";
import { ROLES, type Role } from "@/lib/team-shared";
import { newLinkAction, removeAction, setRoleAction, type LinkState, type MemberState } from "../actions";
import { ShareLink } from "../share-link";

const primary =
  "min-h-11 rounded-md bg-accent px-4 text-sm font-semibold text-on-accent transition-transform active:scale-[0.98] disabled:opacity-60";

export function RoleForm({ userId, role }: { userId: string; role: Role }) {
  const [state, action, pending] = useActionState<MemberState, FormData>(setRoleAction, {});
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="userId" value={userId} />
      {(Object.keys(ROLES) as Role[]).reverse().map((option) => (
        <label
          key={option}
          className="flex cursor-pointer items-start gap-3 rounded-md border border-line p-3 has-[:checked]:border-accent has-[:checked]:bg-accent/10"
        >
          <input type="radio" name="role" value={option} defaultChecked={option === role} className="mt-1 accent-[var(--accent)]" />
          <span>
            <span className="block text-sm font-semibold">{ROLES[option].label}</span>
            <span className="block text-sm text-muted">{ROLES[option].detail}</span>
          </span>
        </label>
      ))}
      {state.error ? (
        <p role="alert" className="text-sm text-danger">
          {state.error}
        </p>
      ) : null}
      <div className="mt-1 flex items-center gap-3">
        <button type="submit" disabled={pending} className={`${primary} w-fit`}>
          {pending ? "Saving…" : "Save"}
        </button>
        {state.saved && !pending ? <span className="text-sm text-muted">Saved</span> : null}
      </div>
    </form>
  );
}

type LinkProps = { userId: string; name: string; email: string; businessName: string };

export function InviteLink({ userId, name, email, businessName }: LinkProps) {
  const [state, action, pending] = useActionState<LinkState, FormData>(newLinkAction, {});
  if (state.link) return <ShareLink link={state.link} name={name} email={email} businessName={businessName} />;
  return (
    <form action={action} className="flex flex-col gap-2">
      <input type="hidden" name="userId" value={userId} />
      {state.error ? (
        <p role="alert" className="text-sm text-danger">
          {state.error}
        </p>
      ) : null}
      <button type="submit" disabled={pending} className={`${primary} w-fit`}>
        {pending ? "Making…" : "Make a new invite link"}
      </button>
    </form>
  );
}

export function RemoveMember({ userId, name }: { userId: string; name: string }) {
  const [state, action, pending] = useActionState<MemberState, FormData>(removeAction, {});
  const [asked, setAsked] = useState(false);
  const danger = "min-h-11 w-fit rounded-md px-4 text-sm font-semibold transition-transform active:scale-[0.98] disabled:opacity-60";
  if (!asked) {
    return (
      <button type="button" onClick={() => setAsked(true)} className={`${danger} border border-line text-danger`}>
        Remove {name.split(" ")[0]}
      </button>
    );
  }
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="userId" value={userId} />
      <button type="submit" disabled={pending} className={`${danger} bg-danger text-background`}>
        {pending ? "Removing…" : `Yes, remove ${name}`}
      </button>
      <button type="button" onClick={() => setAsked(false)} className={`${danger} text-muted`}>
        Cancel
      </button>
      {state.error ? (
        <p role="alert" className="w-full text-sm text-danger">
          {state.error}
        </p>
      ) : null}
    </form>
  );
}
