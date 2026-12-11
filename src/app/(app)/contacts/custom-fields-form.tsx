"use client";

import { useActionState, useTransition, type FormEvent } from "react";
import type { CustomField, FieldValue } from "@/lib/custom-fields";
import { saveCustomFieldsAction } from "./actions";

type Props = { contactId: string; fields: CustomField[]; values: Record<string, FieldValue> };

const inputClass =
  "min-h-10 w-full rounded-md border border-line bg-background px-3 text-base font-normal outline-none focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/25";

function Control({ field, value }: { field: CustomField; value: FieldValue | undefined }) {
  const name = `field:${field.id}`;
  const single = Array.isArray(value) ? value.join(", ") : value === undefined ? "" : String(value);
  const chosen = Array.isArray(value) ? value : value === undefined ? [] : [String(value)];

  switch (field.type) {
    case "LARGE_TEXT":
      return <textarea id={name} name={name} rows={3} defaultValue={single} placeholder={field.placeholder ?? ""} className={`${inputClass} py-2`} />;
    case "TEXTBOX_LIST":
      return (
        <textarea
          id={name}
          name={name}
          rows={3}
          defaultValue={chosen.join("\n")}
          placeholder="One per line"
          className={`${inputClass} py-2`}
        />
      );
    case "SINGLE_OPTIONS":
      return (
        <select id={name} name={name} defaultValue={single} className={inputClass}>
          <option value="">Select</option>
          {field.options.map((option) => (
            <option key={option}>{option}</option>
          ))}
        </select>
      );
    case "RADIO":
    case "CHECKBOX":
    case "MULTIPLE_OPTIONS": {
      const type = field.type === "RADIO" ? "radio" : "checkbox";
      return (
        <span role="group" aria-labelledby={`${name}-label`} className="flex flex-col gap-1.5 font-normal">
          {field.type === "RADIO" ? (
            <label className="flex items-center gap-2 text-muted">
              <input type="radio" name={name} value="" defaultChecked={chosen.length === 0} /> None
            </label>
          ) : null}
          {field.options.map((option) => (
            <label key={option} className="flex items-center gap-2">
              <input type={type} name={name} value={option} defaultChecked={chosen.includes(option)} /> {option}
            </label>
          ))}
        </span>
      );
    }
    case "FILE_UPLOAD":
      return <p className="text-sm font-normal text-muted">File attachments are not built yet.</p>;
    default: {
      const type =
        field.type === "EMAIL" ? "email" : field.type === "PHONE" ? "tel" : field.type === "DATE" ? "date" : "text";
      return (
        <input
          id={name}
          name={name}
          type={type}
          inputMode={field.type === "NUMERICAL" || field.type === "MONETORY" ? "decimal" : undefined}
          defaultValue={single}
          placeholder={field.placeholder ?? ""}
          autoComplete="off"
          className={inputClass}
        />
      );
    }
  }
}

export function CustomFieldsForm({ contactId, fields, values }: Props) {
  const [state, action, pending] = useActionState(saveCustomFieldsAction, {});
  // Submitting by hand keeps what was typed when the save is refused
  // (the browser's own form reset would wipe selects and tick boxes).
  const [, startTransition] = useTransition();
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    startTransition(() => action(data));
  };

  const folders = new Map<string, CustomField[]>();
  for (const field of fields) {
    const folder = field.folderName ?? "Additional Info";
    folders.set(folder, [...(folders.get(folder) ?? []), field]);
  }

  return (
    <form action={action} onSubmit={onSubmit} className="flex flex-col gap-2">
      <input type="hidden" name="id" value={contactId} />
      {[...folders].map(([folder, list]) => (
        <details key={folder} open className="border-t border-line pt-3">
          <summary className="cursor-pointer text-xs font-semibold text-muted">{folder}</summary>
          <div className="mt-3 flex flex-col gap-4">
            {list.map((field) => {
              const grouped = field.type === "RADIO" || field.type === "CHECKBOX" || field.type === "MULTIPLE_OPTIONS";
              const name = `field:${field.id}`;
              return (
                <div key={field.id} className="flex flex-col gap-1.5 text-sm font-medium">
                  {field.type !== "FILE_UPLOAD" ? <input type="hidden" name="shown" value={field.id} /> : null}
                  {grouped ? <span id={`${name}-label`}>{field.name}</span> : <label htmlFor={name}>{field.name}</label>}
                  <Control field={field} value={values[field.id]} />
                </div>
              );
            })}
          </div>
        </details>
      ))}
      <div className="flex items-center gap-3 py-3">
        <button type="submit" disabled={pending} className="h-10 rounded-md bg-accent px-4 text-sm font-semibold text-on-accent disabled:opacity-60">
          {pending ? "Saving…" : "Save fields"}
        </button>
        {state.error ? (
          <p role="alert" className="text-sm text-danger">
            {state.error}
          </p>
        ) : state.saved ? (
          <p role="status" className="text-sm text-muted">
            Saved
          </p>
        ) : null}
      </div>
    </form>
  );
}
