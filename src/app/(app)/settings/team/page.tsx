import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Icon } from "@/components/icons";
import { db } from "@/lib/db";
import { initials } from "@/lib/format";
import { requireUser } from "@/lib/session";
import { listTeam, ROLES, type Member } from "@/lib/team";
import { SettingsHeader } from "../settings-header";

export const metadata: Metadata = { title: "Team" };

export default function TeamPage() {
  return (
    <>
      <SettingsHeader active="Team" />
      <div className="flex flex-1 flex-col gap-4 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
          <Body />
        </Suspense>
      </div>
    </>
  );
}

async function Body() {
  const user = await requireUser();
  const team = await listTeam(db(), user);
  const admin = user.role === "admin";
  return (
    <div className="flex max-w-xl flex-col gap-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-muted">
          {team.length === 1 ? "Just you so far." : `${team.length} people work in ${user.locationName}.`}
        </p>
        {admin ? (
          <Link
            href="/settings/team/new"
            className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-full bg-accent px-4 text-sm font-semibold text-on-accent transition-transform active:scale-[0.97]"
          >
            <Icon name="plus" size={18} strokeWidth={2.4} />
            Add team member
          </Link>
        ) : null}
      </div>

      <ul className="overflow-hidden rounded-lg bg-background md:border md:border-line">
        {team.map((member) => (
          <li key={member.userId} className="border-t border-line first:border-t-0">
            {admin && !member.isYou ? (
              <Link href={`/settings/team/${member.userId}`} className="flex min-h-16 items-center gap-3 px-4 py-3 hover:bg-surface">
                <Row member={member} />
                <Icon name="chevron" size={18} strokeWidth={2.2} className="shrink-0 text-muted" />
              </Link>
            ) : (
              <div className="flex min-h-16 items-center gap-3 px-4 py-3">
                <Row member={member} />
              </div>
            )}
          </li>
        ))}
      </ul>

      <dl className="grid gap-2 rounded-lg bg-background p-4 text-sm md:border md:border-line">
        {Object.values(ROLES).map((role) => (
          <div key={role.label}>
            <dt className="font-semibold">{role.label}</dt>
            <dd className="text-muted">{role.detail}</dd>
          </div>
        ))}
      </dl>
      {admin ? null : <p className="text-sm text-muted">Only an admin can add people or change what they can do.</p>}
    </div>
  );
}

function Row({ member }: { member: Member }) {
  return (
    <>
      <span
        aria-hidden
        className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent/15 text-sm font-bold text-accent"
      >
        {initials(member.name)}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">
          {member.name}
          {member.isYou ? <span className="font-normal text-muted"> (you)</span> : null}
        </span>
        <span className="block truncate text-sm text-muted">{member.email}</span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1">
        <span className="text-xs font-semibold text-muted">{ROLES[member.role].label}</span>
        {member.status === "invited" ? (
          <span className="rounded-full bg-warn/15 px-2 py-0.5 text-[11px] font-semibold text-warn">Invited</span>
        ) : null}
      </span>
    </>
  );
}
