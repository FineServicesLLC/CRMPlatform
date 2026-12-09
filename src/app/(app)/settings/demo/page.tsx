import type { Metadata } from "next";
import { Suspense } from "react";
import { isSiteOwner } from "@/lib/accounts";
import { requireUser } from "@/lib/session";
import { SettingsHeader } from "../settings-header";
import { DemoForm } from "./demo-form";

export const metadata: Metadata = { title: "Demo account" };

export default function DemoPage() {
  return (
    <>
      <SettingsHeader active="Demo account" />
      <div className="flex-1 bg-surface p-4 md:p-6">
        <section className="max-w-3xl rounded-lg border border-line bg-background p-5">
          <h2 className="text-base font-semibold">Demo account</h2>
          <p className="mb-5 mt-1 text-sm text-muted">
            A separate practice business with made-up customers, for app reviewers and outside testers. Whoever signs
            in with it sees only the practice business and none of your real customers.
          </p>
          <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
            <Body />
          </Suspense>
        </section>
      </div>
    </>
  );
}

async function Body() {
  const user = await requireUser();
  if (!(await isSiteOwner(user.userId))) {
    return <p className="text-sm text-muted">Only the site owner can create a demo account.</p>;
  }
  return <DemoForm />;
}
