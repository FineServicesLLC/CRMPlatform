"use client";

import { useActionState } from "react";
import { Field } from "@/components/field";
import { createFieldAction } from "./actions";

type Props = { types: [string, string][]; objects: [string, string][] };

const selectClass =
  "h-10 rounded-md border border-line bg-background px-3 text-base font-normal outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";

export function NewFieldForm({ types, objects }: Props) {
  const [state, action, pending] = useActionState(createFieldAction, {});
  return (
    <form action={action} className="flex flex-col gap-4">
      <Field label="Field name" name="name" autoComplete="off" required />
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Belongs to
        <select name="object" className={selectClass}>
          {objects.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Field type
        <select name="type" className={selectClass}>
          {types.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <Field label="Folder" name="folderName" autoComplete="off" hint="Optional. Fields in the same folder show together." />
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Options
        <textarea
          name="options"
          rows={4}
          className="rounded-md border border-line bg-background p-3 text-base font-normal outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25"
        />
        <span className="text-xs font-normal text-muted">One per line. Only for dropdown, radio and checkbox fields.</span>
      </label>
      <Field label="Placeholder" name="placeholder" autoComplete="off" hint="Optional grey hint inside the empty box." />
      <div className="flex items-center gap-3">
        <button type="submit" disabled={pending} className="h-10 rounded-md bg-accent px-4 text-sm font-semibold text-on-accent disabled:opacity-60">
          {pending ? "Adding…" : "Add field"}
        </button>
        {state.error ? (
          <p role="alert" className="text-sm text-danger">
            {state.error}
          </p>
        ) : state.saved ? (
          <p role="status" className="text-sm text-muted">
            Added
          </p>
        ) : null}
      </div>
    </form>
  );
}
