"use client";

import { useActionState, useTransition, type FormEvent } from "react";
import { importAction } from "./actions";

const button = "h-10 rounded-md px-4 text-sm font-semibold disabled:opacity-60";

export function ImportForm({ fileNames }: { fileNames: string[] }) {
  const [state, action, pending] = useActionState(importAction, {});
  const [, startTransition] = useTransition();
  // Submitted by hand so the chosen files stay selected between the two steps.
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const step = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") ?? "check";
    data.set("step", step);
    startTransition(() => action(data));
  };
  const ready = !!state.found && !state.missing?.length && !state.imported;
  const failed = state.imported?.checks.filter((check) => !check.ok) ?? [];

  return (
    <form onSubmit={onSubmit} className="flex flex-col gap-5">
      <label className="flex flex-col gap-1.5 text-sm font-medium">
        Export files
        <input
          type="file"
          name="files"
          multiple
          required
          accept=".csv,.txt"
          className="rounded-md border border-dashed border-line bg-surface p-4 text-sm font-normal file:mr-3 file:rounded-md file:border-0 file:bg-accent file:px-3 file:py-1.5 file:text-sm file:font-semibold file:text-on-accent"
        />
        <span className="text-xs font-normal text-muted">
          Open the export folder, select all the files and choose them together. The {fileNames.length} files used are: {fileNames.join(", ")}. Others are ignored.
        </span>
      </label>

      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" name="step" value="check" disabled={pending} className={`${button} border border-line`}>
          {pending ? "Working…" : "Check the files"}
        </button>
        {ready ? (
          <button type="submit" name="step" value="import" disabled={pending} className={`${button} bg-accent text-on-accent`}>
            Import now
          </button>
        ) : null}
        {state.error ? (
          <p role="alert" className="text-sm text-danger">
            {state.error}
          </p>
        ) : null}
      </div>

      {state.missing?.length ? (
        <p role="alert" className="rounded-md bg-danger/10 p-3 text-sm text-danger">
          These files were not among the ones you chose: {state.missing.join(", ")}. Choose them all and check again.
        </p>
      ) : null}

      {state.imported ? (
        <section aria-label="Import result" className="rounded-md border border-line p-4">
          <h3 className="text-sm font-semibold">
            {failed.length === 0 ? "Imported. Every count matches the files." : `Imported, but ${failed.length} count(s) do not match.`}
          </h3>
          <table className="mt-3 w-full text-left text-sm">
            <thead className="text-xs text-muted">
              <tr>
                <th scope="col" className="py-1 font-semibold">Check</th>
                <th scope="col" className="py-1 font-semibold">In the files</th>
                <th scope="col" className="py-1 font-semibold">In the platform</th>
                <th scope="col" className="py-1 font-semibold">Match</th>
              </tr>
            </thead>
            <tbody>
              {state.imported.checks.map((check) => (
                <tr key={check.what} className="border-t border-line">
                  <td className="py-1.5 pr-3">{check.what}</td>
                  <td className="py-1.5 pr-3 tabular-nums">{check.expected}</td>
                  <td className="py-1.5 pr-3 tabular-nums">{check.found}</td>
                  <td className={`py-1.5 font-medium ${check.ok ? "text-accent" : "text-danger"}`}>{check.ok ? "Yes" : "No"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : state.found ? (
        <section aria-label="What the files contain" className="rounded-md border border-line p-4">
          <h3 className="text-sm font-semibold">What the files contain</h3>
          <dl className="mt-3 grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-sm sm:max-w-xs">
            {state.found.map((row) => (
              <div key={row.what} className="contents">
                <dt>{row.what}</dt>
                <dd className="text-right tabular-nums">{row.count}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-3 text-xs text-muted">Nothing has been saved yet. Importing twice is safe: records are matched, not duplicated.</p>
        </section>
      ) : null}

      {state.warnings?.length ? (
        <section aria-label="Things to know" className="rounded-md border border-line p-4">
          <h3 className="text-sm font-semibold">Things to know ({state.warnings.length})</h3>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted">
            {state.warnings.map((warning, index) => (
              <li key={index}>{warning}</li>
            ))}
          </ul>
        </section>
      ) : null}
    </form>
  );
}
