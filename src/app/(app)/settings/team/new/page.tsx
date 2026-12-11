import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { requireUser } from "@/lib/session";
import { InviteForm } from "./invite-form";

export const metadata: Metadata = { title: "Add team member" };

export default function NewMemberPage() {
  return (
    <>
      <header className="flex items-center gap-3 border-b border-line bg-background px-6 py-3">
        <h1 className="text-lg font-semibold">Add team member</h1>
      </header>
      <div className="flex flex-1 flex-col gap-4 bg-surface p-4 md:p-6">
        <Link href="/settings/team" className="w-fit text-sm font-medium text-accent">
          ‹ Team
        </Link>
        <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
          <Body />
        </Suspense>
      </div>
    </>
  );
}

async function Body() {
  const user = await requireUser();
  if (user.role !== "admin") return <p className="text-sm text-muted">Only an admin can add people to the team.</p>;
  return <InviteForm businessName={user.locationName} />;
}
