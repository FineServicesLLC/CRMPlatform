"use server";

import { db } from "@/lib/db";
import {
  applyImport,
  EXPORT_FILES,
  ImportError,
  readExport,
  reconcile,
  type Check,
  type ExportFileKey,
  type ExportFiles,
} from "@/lib/import/ghl-export";
import { requireUser } from "@/lib/session";

export type ImportState = {
  error?: string;
  /** What the files contain, before anything is written. */
  found?: { what: string; count: number }[];
  warnings?: string[];
  missing?: string[];
  /** Set once the import has run. */
  imported?: { created: Record<string, number>; updated: Record<string, number>; checks: Check[] };
};

const MAX_FILE_BYTES = 5 * 1024 * 1024;

async function readFiles(form: FormData): Promise<ExportFiles> {
  const files: ExportFiles = {};
  for (const entry of form.getAll("files")) {
    if (!(entry instanceof File) || entry.size === 0) continue;
    if (entry.size > MAX_FILE_BYTES) throw new ImportError(`${entry.name} is too large.`);
    const key = (Object.keys(EXPORT_FILES) as ExportFileKey[]).find((candidate) => EXPORT_FILES[candidate] === entry.name);
    if (key) files[key] = await entry.text();
  }
  return files;
}

export async function importAction(_previous: ImportState, form: FormData): Promise<ImportState> {
  const user = await requireUser();
  if (user.role !== "admin") return { error: "Only an admin can import." };
  const actor = { userId: user.userId, locationId: user.locationId };

  try {
    const plan = readExport(await readFiles(form), user.timezone);
    const state: ImportState = {
      found: [
        { what: "Contacts", count: plan.contacts.length },
        { what: "Opportunities", count: plan.opportunities.length },
        { what: "Pipeline stages", count: plan.pipeline?.stages.length ?? 0 },
        { what: "Tasks", count: plan.tasks.length },
        { what: "Tags", count: plan.tags.length },
        { what: "Custom fields", count: plan.fields.length },
        { what: "Custom values", count: plan.customValues.length },
        { what: "Notes", count: plan.contacts.filter((contact) => contact.note).length },
      ],
      warnings: plan.warnings,
      missing: plan.missingFiles,
    };
    if (form.get("step") !== "import" || plan.missingFiles.length) return state;

    const result = await applyImport(db(), actor, plan);
    return { ...state, imported: { ...result, checks: await reconcile(db(), actor, plan) } };
  } catch (error) {
    if (error instanceof ImportError) return { error: error.message };
    if (error instanceof Error && /quoted value/.test(error.message)) return { error: "One of the files is damaged or cut off." };
    throw error;
  }
}
