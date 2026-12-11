import type { Metadata } from "next";
import { Suspense } from "react";
import { listApiKeys } from "@/lib/api-keys";
import { db } from "@/lib/db";
import { formatAgo, formatDateTime } from "@/lib/format";
import { requireUser } from "@/lib/session";
import { SettingsHeader } from "../settings-header";
import { revokeKeyAction } from "./actions";
import { KeyForm } from "./key-form";

export const metadata: Metadata = { title: "API access" };

export default function ApiAccessPage() {
  return (
    <>
      <SettingsHeader active="API access" />
      <div className="flex-1 bg-surface p-4 md:p-6">
        <section className="max-w-3xl rounded-lg border border-line bg-background p-5">
          <h2 className="text-base font-semibold">API access</h2>
          <p className="mb-5 mt-1 text-sm text-muted">
            A key lets a helper you trust, such as an AI assistant or a report, read your leads, pipeline and
            dashboard numbers without signing in. Keys can only read. They cannot change or delete anything, and you
            can turn one off here at any time.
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
  if (user.role !== "admin") {
    return <p className="text-sm text-muted">Only an admin can make or turn off keys.</p>;
  }
  const keys = await listApiKeys(db(), user);
  return (
    <div className="grid gap-6">
      <KeyForm />
      {keys.length ? (
        <ul className="divide-y divide-line rounded-md border border-line text-sm">
          {keys.map((key) => (
            <li key={key.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
              <div className="min-w-0">
                <p className={`font-medium ${key.revokedAt ? "text-muted line-through" : ""}`}>{key.name}</p>
                <p className="text-xs text-muted">
                  <span className="font-mono">{key.prefix}…</span> · made {formatDateTime(key.dateAdded, user.timezone)}
                  {key.createdBy ? ` by ${key.createdBy}` : ""} ·{" "}
                  {key.revokedAt
                    ? `turned off ${formatDateTime(key.revokedAt, user.timezone)}`
                    : key.lastUsedAt
                      ? `last used ${formatAgo(key.lastUsedAt)}`
                      : "never used"}
                </p>
              </div>
              {key.revokedAt ? null : (
                <form action={revokeKeyAction}>
                  <input type="hidden" name="id" value={key.id} />
                  <button type="submit" className="rounded-md border border-line px-3 py-1.5 text-sm text-red-600 hover:bg-surface">
                    Turn off
                  </button>
                </form>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">No keys yet.</p>
      )}
    </div>
  );
}
