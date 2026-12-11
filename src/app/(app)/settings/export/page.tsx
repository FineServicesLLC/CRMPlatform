import type { Metadata } from "next";
import { Suspense } from "react";
import { requireUser } from "@/lib/session";
import { SettingsHeader } from "../settings-header";

export const metadata: Metadata = { title: "Export" };

const DOWNLOADS = [
  { what: "everything", label: "Everything", detail: "Every record the business has, in one file. Keep it as a backup or take it anywhere." },
  { what: "contacts", label: "Contacts spreadsheet", detail: "One row per contact with tags and custom fields. Opens in Excel or Google Sheets." },
  { what: "opportunities", label: "Opportunities spreadsheet", detail: "One row per opportunity with its contact, stage, status and value." },
];

export default function ExportPage() {
  return (
    <>
      <SettingsHeader active="Export" />
      <div className="flex-1 bg-surface p-4 md:p-6">
        <section className="max-w-3xl rounded-lg border border-line bg-background p-5">
          <h2 className="text-base font-semibold">Export your data</h2>
          <p className="mb-5 mt-1 text-sm text-muted">Your data is yours. Download it whenever you like; nothing is changed by exporting.</p>
          <Suspense fallback={<p className="text-sm text-muted">Loading…</p>}>
            <Downloads />
          </Suspense>
        </section>
      </div>
    </>
  );
}

async function Downloads() {
  const user = await requireUser();
  if (user.role !== "admin") return <p className="text-sm text-muted">Only an admin can export.</p>;
  return (
    <ul className="flex flex-col gap-3">
      {DOWNLOADS.map((item) => (
        <li key={item.what} className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-line p-4">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{item.label}</p>
            <p className="text-sm text-muted">{item.detail}</p>
          </div>
          <a
            href={`/settings/export/download?what=${item.what}`}
            download
            className="flex h-9 items-center rounded-md bg-accent px-3 text-sm font-semibold text-on-accent"
          >
            Download
          </a>
        </li>
      ))}
    </ul>
  );
}
