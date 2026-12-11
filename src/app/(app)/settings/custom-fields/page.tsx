import type { Metadata } from "next";
import { Suspense } from "react";
import { FIELD_TYPES, listFields, type FieldObject } from "@/lib/custom-fields";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { SettingsHeader } from "../settings-header";
import { deleteFieldAction } from "./actions";
import { NewFieldForm } from "./new-field-form";
import { RenameField } from "./rename-field";

export const metadata: Metadata = { title: "Custom fields" };

const OBJECT_LABELS: Record<FieldObject, string> = { contact: "Contact", opportunity: "Opportunity", business: "Company" };

export default function CustomFieldsPage() {
  return (
    <>
      <SettingsHeader active="Custom fields" />
      <div className="flex-1 bg-surface p-4 md:p-6">
        <Suspense fallback={<p className="text-sm text-muted">Loading fields…</p>}>
          <Fields />
        </Suspense>
      </div>
    </>
  );
}

async function Fields() {
  const user = await requireUser();
  const fields = await listFields(db(), { userId: user.userId, locationId: user.locationId });
  const isAdmin = user.role === "admin";

  return (
    <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[minmax(0,1fr)_22rem]">
      <section className="min-w-0 rounded-lg border border-line bg-background">
        {fields.length === 0 ? (
          <p className="p-10 text-center text-sm text-muted">No custom fields yet.</p>
        ) : (
          <div className="relative overflow-x-auto">
            <table className="w-full min-w-[44rem] text-left text-sm">
              <thead className="text-xs text-muted">
                <tr className="border-b border-line">
                  {["Field name", "Object", "Folder", "Unique key", "Field type", ""].map((heading, index) => (
                    <th key={index} scope="col" className="whitespace-nowrap px-4 py-2.5 font-semibold">
                      {heading || <span className="sr-only">Actions</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {fields.map((field) => (
                  <tr key={field.id} className="border-b border-line last:border-b-0">
                    <td className="px-4 py-2.5 font-medium">{field.name}</td>
                    <td className="px-4 py-2.5">{OBJECT_LABELS[field.object]}</td>
                    <td className="px-4 py-2.5">{field.folderName ?? ""}</td>
                    <td className="px-4 py-2.5 font-mono text-xs">{`{{ ${field.key} }}`}</td>
                    <td className="whitespace-nowrap px-4 py-2.5">{FIELD_TYPES[field.type]}</td>
                    <td className="px-4 py-2.5 text-right">
                      {isAdmin ? (
                        <span className="inline-flex items-center gap-4">
                        <RenameField id={field.id} name={field.name} />
                        <details className="relative inline-block text-left">
                          <summary className="cursor-pointer list-none text-xs text-muted hover:text-danger">Delete</summary>
                          <form action={deleteFieldAction} className="absolute right-0 z-10 mt-1 w-60 rounded-md border border-line bg-background p-3 shadow-md">
                            <input type="hidden" name="fieldId" value={field.id} />
                            <p className="mb-2 text-xs text-muted">This also deletes what is saved in this field on every record.</p>
                            <button type="submit" className="h-8 rounded-md border border-danger px-3 text-xs font-medium text-danger">
                              Delete {field.name}
                            </button>
                          </form>
                        </details>
                        </span>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <section className="rounded-lg border border-line bg-background p-5">
        <h2 className="mb-4 text-base font-semibold">Add field</h2>
        {isAdmin ? (
          <NewFieldForm types={Object.entries(FIELD_TYPES)} objects={Object.entries(OBJECT_LABELS)} />
        ) : (
          <p className="text-sm text-muted">Only an admin can add, rename or delete custom fields.</p>
        )}
      </section>
    </div>
  );
}
