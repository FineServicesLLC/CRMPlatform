import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { db } from "@/lib/db";
import { getPublicForm } from "@/lib/forms";
import { LeadForm } from "./lead-form";

// Search engines have no business listing a form link.
export const metadata: Metadata = { title: "Request a quote", robots: { index: false, follow: false } };

/** Public: the page a lead form's link opens. No sign-in. */
export default function PublicFormPage({ params }: PageProps<"/f/[slug]">) {
  return (
    <main className="mx-auto w-full max-w-xl flex-1 px-5 py-8">
      <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
        <Shown params={params} />
      </Suspense>
    </main>
  );
}

async function Shown({ params }: Pick<PageProps<"/f/[slug]">, "params">) {
  await connection();
  const { slug } = await params;
  const form = await getPublicForm(db(), slug);
  if (!form) notFound();
  return (
    <>
      <p className="text-sm font-semibold text-accent">{form.businessName}</p>
      <h1 className="mt-1 text-2xl font-semibold">{form.headline ?? "Request a quote"}</h1>
      {form.intro ? <p className="mt-2 whitespace-pre-wrap text-base text-muted">{form.intro}</p> : null}
      <div className="mt-6">
        <LeadForm slug={form.slug} questions={form.questions} submitLabel={form.submitLabel} />
      </div>
      <p className="mt-6 text-xs text-muted">
        We only use what you send to answer your request.{" "}
        <Link href="/privacy" className="underline">
          Privacy policy
        </Link>
      </p>
    </>
  );
}
