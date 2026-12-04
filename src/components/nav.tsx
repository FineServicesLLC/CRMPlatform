"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

type Item = { label: string; href?: string; match?: string };

// The order people already know. Entries without a link are not built yet.
const GROUPS: Item[][] = [
  [
    { label: "Launchpad" },
    { label: "Dashboard" },
    { label: "Conversations", href: "/conversations" },
    { label: "Calendars" },
    { label: "Contacts", href: "/contacts" },
    { label: "Opportunities", href: "/opportunities" },
    { label: "Payments" },
  ],
  [
    { label: "AI Agents" },
    { label: "Marketing" },
    { label: "Automation" },
    { label: "Sites" },
    { label: "Memberships" },
    { label: "Media Storage" },
    { label: "Reputation" },
    { label: "Reporting" },
  ],
  [{ label: "Settings", href: "/settings/custom-fields", match: "/settings" }],
];

export function Nav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="flex gap-1 overflow-x-auto text-sm md:flex-col md:overflow-visible">
      {GROUPS.map((group, index) => (
        <div
          key={index}
          className={`flex gap-1 md:flex-col ${index ? "md:mt-3 md:border-t md:border-white/10 md:pt-3" : ""}`}
        >
          {group.map((item) => {
            if (!item.href) {
              return (
                <span
                  key={item.label}
                  title="Coming soon: this part is still being built"
                  aria-disabled="true"
                  className="flex cursor-default items-center justify-between gap-2 whitespace-nowrap rounded-md px-3 py-2 text-rail-text/50"
                >
                  {item.label}
                  <span className="rounded-full border border-white/15 px-1.5 py-px text-[10px] font-medium uppercase tracking-wide text-rail-text/60">
                    Soon
                  </span>
                </span>
              );
            }
            const base = item.match ?? item.href;
            const active = pathname === base || pathname.startsWith(`${base}/`);
            return (
              <Link
                key={item.label}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`whitespace-nowrap rounded-md px-3 py-2 font-medium ${
                  active ? "bg-white/10 text-white" : "text-rail-text hover:bg-white/5"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </div>
      ))}
    </nav>
  );
}
