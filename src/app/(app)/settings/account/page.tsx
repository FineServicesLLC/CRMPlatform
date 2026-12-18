import type { Metadata } from "next";
import { Suspense } from "react";
import { db } from "@/lib/db";
import { planAccountDeletion } from "@/lib/delete-account";
import { requireUser } from "@/lib/session";
import { SettingsHeader } from "../settings-header";
import { DeleteAccountForm } from "./delete-account-form";

export const metadata: Metadata = { title: "Account" };

export default function AccountPage() {
  return (
    <>
      <SettingsHeader active="Account" />
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
          <Details />
        </Suspense>
      </div>
    </>
  );
}

async function Details() {
  const user = await requireUser();
  const plan = await planAccountDeletion(db(), user.userId);
  return (
    <div className="flex max-w-xl flex-col gap-4">
      <section className="rounded-lg border border-line bg-background p-5">
        <h2 className="text-base font-semibold">Your account</h2>
        <p className="mt-1 text-sm text-muted">
          Signed in as {user.name} ({user.email})
        </p>
      </section>
      <section className="rounded-lg border border-line bg-background p-5">
        <h2 className="text-base font-semibold">Delete account</h2>
        <ul className="mb-5 mt-2 list-disc space-y-1 pl-5 text-sm text-muted">
          <li>Your sign-in is removed for good. This can&apos;t be undone.</li>
          {plan.deletes.map((name) => (
            <li key={`d-${name}`}>
              <span className="font-medium text-foreground">{name}</span> is deleted too, with all its contacts, messages and history, because no one else is on it.
            </li>
          ))}
          {plan.leaves.map((name) => (
            <li key={`l-${name}`}>
              You leave <span className="font-medium text-foreground">{name}</span>. It stays for the rest of the team.
            </li>
          ))}
        </ul>
        {plan.blocked ? <p className="text-sm text-danger">{plan.blocked}</p> : <DeleteAccountForm />}
      </section>
    </div>
  );
}
