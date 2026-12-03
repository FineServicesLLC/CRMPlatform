import type { Metadata } from "next";
import { Suspense } from "react";
import { EXPORT_FILES } from "@/lib/import/ghl-export";
import { requireUser } from "@/lib/session";
import { SettingsHeader } from "../settings-header";
import { ImportForm } from "./import-form";

export const metadata: Metadata = { title: "Import" };

export default function ImportPage() {
  return (
    <>
      <SettingsHeader active="Import" />
      <div className="flex-1 bg-surface p-4 md:p-6">
        <section className="max-w-3xl rounded-lg border border-line bg-background p-5">
          <h2 className="text-base font-semibold">Import from the previous system</h2>
          <p className="mb-5 mt-1 text-sm text-muted">
            Brings in contacts, tags, custom fields, the pipeline, opportunities, tasks and notes from the export folder. The files are
            checked first; nothing is saved until you press Import now.
          </p>
          <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
            <Gate />
          </Suspense>
        </section>
      </div>
    </>
  );
}

async function Gate() {
  const user = await requireUser();
  if (user.role !== "admin") return <p className="text-sm text-muted">Only an admin can import.</p>;
  return <ImportForm fileNames={Object.values(EXPORT_FILES)} />;
}
