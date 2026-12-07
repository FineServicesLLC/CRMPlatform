"use client";

import { useState } from "react";

/** Shows a form's full public link and copies it. */
export function CopyLink({ path }: { path: string }) {
  const [copied, setCopied] = useState(false);
  const full = () => `${window.location.origin}${path}`;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <a href={path} target="_blank" rel="noreferrer" className="min-w-0 break-all text-sm font-medium text-accent hover:underline">
        {path}
      </a>
      <button
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(full());
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          } catch {
            // Clipboard can be blocked; the link beside the button still works.
          }
        }}
        className="h-8 rounded-md border border-line px-3 text-xs font-medium hover:border-accent hover:text-accent"
      >
        {copied ? "Copied" : "Copy full link"}
      </button>
    </div>
  );
}
