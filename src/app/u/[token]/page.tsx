import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { unsubscribeTarget } from "@/lib/campaigns";
import { db } from "@/lib/db";
import { UnsubscribeForm } from "./unsubscribe-form";

export const metadata: Metadata = { title: "Unsubscribe", robots: { index: false, follow: false } };

/**
 * Public: the unsubscribe link at the bottom of a campaign email. Opening it
 * changes nothing (mail scanners open links); pressing the button does.
 */
export default function UnsubscribePage({ params }: PageProps<"/u/[token]">) {
  return (
    <main className="mx-auto w-full max-w-xl flex-1 px-5 py-10">
      <h1 className="mb-4 text-2xl font-semibold">Unsubscribe</h1>
      <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
        <Shown params={params} />
      </Suspense>
    </main>
  );
}

async function Shown({ params }: Pick<PageProps<"/u/[token]">, "params">) {
  await connection();
  const { token } = await params;
  const target = await unsubscribeTarget(db(), decodeURIComponent(token).slice(0, 200), process.env.DATABASE_URL ?? "");
  if (!target) return <p className="text-base text-muted">This link is no longer active.</p>;
  return <UnsubscribeForm token={decodeURIComponent(token)} business={target.business} />;
}
