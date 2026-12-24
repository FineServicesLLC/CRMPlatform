"use client";

import { useEffect, useState, useTransition } from "react";
import { BAR_COLOR, THEME_KEY, matchStatusBar, type Theme } from "@/lib/theme";

const apply = (theme: Theme) => {
  if (theme === "dark") document.documentElement.dataset.theme = "dark";
  else delete document.documentElement.dataset.theme;
  for (const meta of document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')) {
    meta.content = meta.media ? BAR_COLOR[theme].wide : BAR_COLOR[theme].phone;
  }
  matchStatusBar(theme);
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Private windows may refuse storage; the account's choice still applies.
  }
};

/** Makes this device match the look saved on the signed-in person's account. */
export function ThemeSync({ theme }: { theme: Theme }) {
  useEffect(() => apply(theme), [theme]);
  return null;
}

const OPTIONS: { value: Theme; label: string; detail: string }[] = [
  { value: "light", label: "Light", detail: "White background, dark text." },
  { value: "dark", label: "Dark", detail: "Dark background, light text." },
];

/** The Light / Dark choice in Settings. Changes at once and is saved to the account. */
export function ThemeChoice({ current, save }: { current: Theme; save: (theme: Theme) => Promise<void> }) {
  const [chosen, setChosen] = useState(current);
  const [pending, startTransition] = useTransition();
  return (
    <div role="radiogroup" aria-label="Theme" className="grid max-w-md grid-cols-2 gap-3">
      {OPTIONS.map((option) => {
        const active = option.value === chosen;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={active}
            disabled={pending}
            onClick={() => {
              setChosen(option.value);
              apply(option.value);
              startTransition(() => save(option.value));
            }}
            className={`rounded-lg border p-3 text-left ${active ? "border-accent ring-2 ring-accent/25" : "border-line"}`}
          >
            <span
              aria-hidden
              className={`mb-3 flex h-16 items-end rounded-md border p-2 ${
                option.value === "dark" ? "border-[#262930] bg-[#15171b]" : "border-[#e2e3e7] bg-white"
              }`}
            >
              <span className={`h-2 w-2/3 rounded-full ${option.value === "dark" ? "bg-[#f4f4f5]" : "bg-[#171717]"}`} />
            </span>
            <span className="block text-sm font-semibold">{option.label}</span>
            <span className="block text-xs text-muted">{option.detail}</span>
          </button>
        );
      })}
    </div>
  );
}
