import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { db } from "@/lib/db";
import { getSetup } from "@/lib/launchpad";
import { requireUser } from "@/lib/session";

export const metadata: Metadata = { title: "Launchpad" };

export default function LaunchpadPage() {
  return (
    <>
      <header className="border-b border-line bg-background px-6 py-4">
        <h1 className="text-lg font-semibold">Launchpad</h1>
      </header>
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
          <Setup />
        </Suspense>
      </div>
    </>
  );
}

async function Setup() {
  const user = await requireUser();
  const steps = await getSetup(db(), { userId: user.userId, locationId: user.locationId });
  const done = steps.filter((step) => step.done).length;
  return (
    <div className="max-w-3xl">
      <div className="mb-4 rounded-lg border border-line bg-background p-5">
        <p className="text-base font-semibold">
          {done === steps.length ? "Everything is set up." : `${done} of ${steps.length} set up`}
        </p>
        <div
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={steps.length}
          aria-valuenow={done}
          aria-label="Setup progress"
          className="mt-3 h-2 overflow-hidden rounded-full bg-surface"
        >
          <div className="h-full rounded-full bg-accent" style={{ width: `${(done / steps.length) * 100}%` }} />
        </div>
      </div>
      <ul className="divide-y divide-line rounded-lg border border-line bg-background">
        {steps.map((step) => (
          <li key={step.key} className="flex flex-wrap items-center gap-x-4 gap-y-3 p-4">
            <span
              aria-hidden="true"
              className={`flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${
                step.done ? "bg-accent text-on-accent" : "border border-line text-muted"
              }`}
            >
              {step.done ? "✓" : ""}
            </span>
            <div className="min-w-0 flex-1 basis-56">
              <p className="text-sm font-semibold">
                {step.title}
                <span className="sr-only">{step.done ? " (done)" : " (not done yet)"}</span>
              </p>
              <p className="text-xs text-muted">{step.why}</p>
              {step.detail ? <p className="mt-1 text-xs font-medium text-accent">{step.detail}</p> : null}
            </div>
            <Link
              href={step.href}
              className={`flex h-10 shrink-0 items-center rounded-md px-4 text-sm font-semibold ${
                step.done ? "border border-line" : "bg-accent text-on-accent"
              }`}
            >
              {step.action}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
