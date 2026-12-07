import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { db } from "@/lib/db";
import { formatAgo } from "@/lib/format";
import { listForms } from "@/lib/forms";
import { requireUser } from "@/lib/session";
import { createFormAction } from "./actions";

export const metadata: Metadata = { title: "Sites" };

export default function SitesPage() {
  return (
    <>
      <header className="flex flex-wrap items-end gap-x-6 gap-y-2 border-b border-line bg-background px-6 pt-4">
        <h1 className="pb-3 text-lg font-semibold">Sites</h1>
        <div className="flex gap-5 text-sm">
          <span className="border-b-2 border-accent pb-3 font-medium text-accent">Forms</span>
          <span title="Not built yet" className="cursor-default pb-3 text-muted/60">
            Funnels
          </span>
          <span title="Not built yet" className="cursor-default pb-3 text-muted/60">
            Websites
          </span>
        </div>
      </header>
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading forms…</p>}>
          <Forms />
        </Suspense>
      </div>
    </>
  );
}

const card = "rounded-lg border border-line bg-background";

async function Forms() {
  const user = await requireUser();
  const forms = await listForms(db(), { userId: user.userId, locationId: user.locationId });
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <section className={card} aria-label="Forms">
        {forms.length ? (
          <ul className="divide-y divide-line">
            {forms.map((form) => (
              <li key={form.id}>
                <Link href={`/sites/${form.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 p-4 hover:bg-surface">
                  <span className="min-w-0 flex-1 break-words text-sm font-semibold">{form.name}</span>
                  <span className="text-xs text-muted">
                    {form.submissions} {form.submissions === 1 ? "answer" : "answers"}
                    {form.lastAt ? ` · last ${formatAgo(form.lastAt)}` : ""}
                  </span>
                  <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${form.isActive ? "bg-accent text-white" : "bg-surface text-muted"}`}>
                    {form.isActive ? "On" : "Off"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="p-10 text-center text-sm text-muted">
            No forms yet. Make one, share its link in an ad, a text or on your website, and every answer lands in Contacts.
          </p>
        )}
      </section>
      <section className={`${card} p-5`}>
        <h2 className="mb-4 text-base font-semibold">New form</h2>
        {user.role === "admin" ? (
          <ActionForm action={createFormAction} submitLabel="Create form" className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-xs text-muted">
              Name
              <input
                name="name"
                placeholder="Garage floor quote"
                autoComplete="off"
                className="h-10 rounded-md border border-line bg-background px-3 text-sm text-foreground outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25"
              />
            </label>
          </ActionForm>
        ) : (
          <p className="text-sm text-muted">Only an admin can make forms.</p>
        )}
      </section>
    </div>
  );
}
