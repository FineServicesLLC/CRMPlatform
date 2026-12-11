import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { db } from "@/lib/db";
import { formatDateTime, initials } from "@/lib/format";
import { requireUser } from "@/lib/session";
import { getMember } from "@/lib/team";
import { InviteLink, RemoveMember, RoleForm } from "./member-forms";

export const metadata: Metadata = { title: "Team member" };

export default function MemberPage({ params }: PageProps<"/settings/team/[id]">) {
  return (
    <>
      <header className="flex items-center gap-3 border-b border-line bg-background px-6 py-3">
        <h1 className="text-lg font-semibold">Team member</h1>
      </header>
      <div className="flex flex-1 flex-col gap-4 bg-surface p-4 md:p-6">
        <Link href="/settings/team" className="w-fit text-sm font-medium text-accent">
          ‹ Team
        </Link>
        <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
          <Detail params={params} />
        </Suspense>
      </div>
    </>
  );
}

const card = "flex max-w-xl flex-col gap-4 rounded-lg bg-background p-5 md:border md:border-line";

async function Detail({ params }: Pick<PageProps<"/settings/team/[id]">, "params">) {
  const user = await requireUser();
  if (user.role !== "admin") return <p className="text-sm text-muted">Only an admin can change the team.</p>;
  const { id } = await params;
  const member = await getMember(db(), user, id);
  if (!member || member.isYou) notFound();

  return (
    <>
      <section className={`${card} flex-row items-center`}>
        <span
          aria-hidden
          className="flex size-14 shrink-0 items-center justify-center rounded-full bg-accent/15 text-lg font-bold text-accent"
        >
          {initials(member.name)}
        </span>
        <div className="min-w-0">
          <h2 className="truncate text-xl font-semibold">{member.name}</h2>
          <p className="truncate text-sm text-muted">{member.email}</p>
          <p className="mt-1 text-xs text-muted">
            {member.status === "active" ? "Has signed in" : "Invited, has not signed in yet"} · added{" "}
            {formatDateTime(member.dateAdded, user.timezone)}
          </p>
        </div>
      </section>

      <section className={card}>
        <h3 className="font-semibold">What can they do?</h3>
        <RoleForm userId={member.userId} role={member.role} />
      </section>

      {member.status === "invited" ? (
        <section className={card}>
          <div>
            <h3 className="font-semibold">Invite link</h3>
            <p className="mt-1 text-sm text-muted">
              {member.inviteExpiresAt
                ? `Their link works until ${formatDateTime(member.inviteExpiresAt, user.timezone)}. Lost it? Make a new one; the old one stops working.`
                : "Their link has run out. Make a new one to send them."}
            </p>
          </div>
          <InviteLink userId={member.userId} name={member.name} email={member.email} businessName={user.locationName} />
        </section>
      ) : null}

      <section className={card}>
        <div>
          <h3 className="font-semibold">Remove from team</h3>
          <p className="mt-1 text-sm text-muted">
            They are signed out at once and can no longer open {user.locationName}. Their notes and jobs stay.
          </p>
        </div>
        <RemoveMember userId={member.userId} name={member.name} />
      </section>
    </>
  );
}
