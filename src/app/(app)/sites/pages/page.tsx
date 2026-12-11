import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { ActionForm } from "@/components/action-form";
import { db } from "@/lib/db";
import { listPages, TEMPLATES } from "@/lib/site-pages";
import { requireUser } from "@/lib/session";
import { SitesTabs } from "../sites-tabs";
import { createPageAction } from "./actions";

export const metadata: Metadata = { title: "Funnels" };

export default function FunnelsPage() {
  return (
    <>
      <SitesTabs current="pages" />
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading pages…</p>}>
          <Pages />
        </Suspense>
      </div>
    </>
  );
}

const card = "rounded-lg border border-line bg-background";

async function Pages() {
  const user = await requireUser();
  const pages = await listPages(db(), { userId: user.userId, locationId: user.locationId });
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <section className={card} aria-label="Landing pages">
        {pages.length ? (
          <ul className="divide-y divide-line">
            {pages.map((page) => (
              <li key={page.id}>
                <Link href={`/sites/pages/${page.id}`} className="flex flex-wrap items-center gap-x-4 gap-y-1 p-4 hover:bg-surface">
                  <span className="min-w-0 flex-1 break-words text-sm font-semibold">{page.name}</span>
                  <span className="text-xs text-muted">
                    {page.leads} {page.leads === 1 ? "lead" : "leads"}
                    {page.formName ? "" : " · no form"}
                  </span>
                  <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${page.isActive ? "bg-accent text-on-accent" : "bg-surface text-muted"}`}>
                    {page.isActive ? "On" : "Off"}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        ) : (
          <p className="p-10 text-center text-sm text-muted">
            No landing pages yet. Make one, put your photos, prices and reviews on it, and use its link as your ad&apos;s destination. Every lead lands in Contacts.
          </p>
        )}
      </section>
      <section className={`${card} p-5`}>
        <h2 className="text-base font-semibold">New landing page</h2>
        <p className="mb-4 mt-1 text-xs text-muted">
          {TEMPLATES.quote.label}: {TEMPLATES.quote.blurb} A quote form is made with it.
        </p>
        {user.role === "admin" ? (
          <ActionForm action={createPageAction} submitLabel="Create page" className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-xs text-muted">
              Name (only you see this)
              <input
                name="name"
                placeholder="Garage floor ad page"
                autoComplete="off"
                className="h-10 rounded-md border border-line bg-background px-3 text-sm text-foreground outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25"
              />
            </label>
          </ActionForm>
        ) : (
          <p className="text-sm text-muted">Only an admin can make pages.</p>
        )}
      </section>
    </div>
  );
}
