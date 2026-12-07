import type { Metadata } from "next";
import { Suspense } from "react";
import { ThemeChoice } from "@/components/theme";
import { requireUser } from "@/lib/session";
import { SettingsHeader } from "../settings-header";
import { setThemeAction } from "./actions";

export const metadata: Metadata = { title: "Appearance" };

export default function AppearancePage() {
  return (
    <>
      <SettingsHeader active="Appearance" />
      <div className="flex-1 bg-surface p-4 md:p-6">
        <section className="max-w-3xl rounded-lg border border-line bg-background p-5">
          <h2 className="text-base font-semibold">Light or dark</h2>
          <p className="mb-5 mt-1 text-sm text-muted">
            This is your own choice. It follows you to your phone and computer, and nobody else&apos;s screen changes.
          </p>
          <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
            <Choice />
          </Suspense>
        </section>
      </div>
    </>
  );
}

async function Choice() {
  const user = await requireUser();
  return <ThemeChoice current={user.theme} save={setThemeAction} />;
}
