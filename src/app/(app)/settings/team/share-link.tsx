"use client";

import { useState } from "react";
import { INVITE_DAYS } from "@/lib/team-shared";

type Props = { link: string; name: string; email: string; businessName: string };

/**
 * The invite link, with one tap to text it, email it or copy it. Text and
 * email open the phone's own Messages and Mail with the note written, so it
 * goes from the admin's own number or address.
 */
export function ShareLink({ link, name, email, businessName }: Props) {
  const [copied, setCopied] = useState(false);
  const first = name.split(" ")[0] || name;
  const note = `Hi ${first}, I added you to ${businessName} on Pipeline HQ. Open this link to set up your sign-in (it works for ${INVITE_DAYS} days): ${link}`;
  const subject = `Join ${businessName} on Pipeline HQ`;

  const button =
    "flex min-h-11 flex-1 items-center justify-center rounded-md px-4 text-sm font-semibold transition-transform active:scale-[0.98]";
  return (
    <div className="flex flex-col gap-3">
      <p className="break-all rounded-md bg-surface p-3 font-mono text-xs text-muted">{link}</p>
      <div className="flex flex-wrap gap-2">
        <a href={`sms:?&body=${encodeURIComponent(note)}`} className={`${button} bg-accent text-on-accent`}>
          Text it
        </a>
        <a
          href={`mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(note)}`}
          className={`${button} border border-line bg-background`}
        >
          Email it
        </a>
        <button
          type="button"
          className={`${button} border border-line bg-background`}
          onClick={async () => {
            await navigator.clipboard.writeText(note);
            setCopied(true);
          }}
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <p className="text-xs text-muted">
        {first} can also skip the link and use Sign in with Google or Apple, if that account uses {email}.
      </p>
    </div>
  );
}
