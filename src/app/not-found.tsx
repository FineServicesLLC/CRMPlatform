import type { Metadata } from "next";
import Link from "next/link";
import { PublicHeader } from "@/components/public-chrome";

export const metadata: Metadata = { title: "Page not found" };

/** Any address the site doesn't have. Drawn as an empty pipeline stage. */
export default function NotFound() {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <PublicHeader />
      <main className="flex flex-1 items-center justify-center px-5 py-16">
        <div className="w-full max-w-md">
          <div aria-hidden className="mb-8 rounded-xl bg-surface p-2.5">
            <div className="flex items-baseline justify-between px-1 pb-2">
              <p className="text-[13px] font-semibold">Page not found</p>
              <p className="text-[11px] tabular-nums text-muted">0</p>
            </div>
            <div className="flex h-24 items-center justify-center rounded-lg border-2 border-dashed border-line text-[13px] text-muted">
              Nothing in this stage
            </div>
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight">This page isn&apos;t here.</h1>
          <p className="mt-3 text-muted">The link may be old or mistyped. Head back and pick up where you left off.</p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link
              href="/dashboard"
              className="rounded-md bg-accent px-5 py-3 text-[15px] font-semibold text-on-accent transition-transform active:scale-[0.97]"
            >
              Go to my dashboard
            </Link>
            <Link href="/" className="rounded-md border border-line px-5 py-3 text-[15px] font-semibold hover:bg-foreground/5">
              Pipeline HQ home
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
