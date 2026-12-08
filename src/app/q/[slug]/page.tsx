import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Suspense } from "react";
import { db } from "@/lib/db";
import { getPublicQuote } from "@/lib/quotes";
import { QuoteFlow } from "./quote-flow";

// Search engines have no business listing a quote link.
export const metadata: Metadata = { title: "Your price", robots: { index: false, follow: false } };

/** Public: the instant quote page. No sign-in. */
export default function QuotePage({ params, searchParams }: PageProps<"/q/[slug]">) {
  return (
    <main className="mx-auto w-full max-w-2xl flex-1 px-5 py-8">
      <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
        <Shown params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Shown({ params, searchParams }: Pick<PageProps<"/q/[slug]">, "params" | "searchParams">) {
  await connection();
  const { slug } = await params;
  const query = await searchParams;
  const token = typeof query.c === "string" ? query.c : undefined;
  const quote = await getPublicQuote(db(), slug, { token });
  if (!quote) notFound();
  return (
    <>
      <p className="text-sm font-semibold text-accent">{quote.businessName}</p>
      <h1 className="mt-1 text-2xl font-semibold">
        {quote.known?.firstName ? `${quote.known.firstName}, here's your price` : quote.headline}
      </h1>
      {quote.intro ? <p className="mt-2 whitespace-pre-wrap text-base text-muted">{quote.intro}</p> : null}
      <div className="mt-6">
        <QuoteFlow quote={quote} token={token ?? ""} />
      </div>
      <p className="mt-8 text-xs text-muted">
        We only use what you send to set up your visit.{" "}
        <Link href="/privacy" className="underline">
          Privacy policy
        </Link>
      </p>
    </>
  );
}
