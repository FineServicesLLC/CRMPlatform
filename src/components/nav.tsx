"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

type Item = { label: string; href?: string; match?: string; short?: string; phone?: false };

// The order people already know. Entries without a link are not built yet.
const GROUPS: Item[][] = [
  [
    { label: "Launchpad", href: "/launchpad", phone: false },
    { label: "Dashboard", href: "/dashboard", short: "Home" },
    { label: "Conversations", href: "/conversations", short: "Inbox" },
    { label: "Calendars", href: "/calendars", short: "Calendar" },
    { label: "Contacts", href: "/contacts" },
    { label: "Opportunities", href: "/opportunities", short: "Pipeline" },
    { label: "Payments", href: "/payments", phone: false },
  ],
  [
    { label: "AI Agents", href: "/ai-agents", phone: false },
    { label: "Marketing", href: "/marketing", phone: false },
    { label: "Automation", href: "/automation", phone: false },
    { label: "Sites", href: "/sites", phone: false },
    { label: "Memberships", href: "/memberships", phone: false },
    { label: "Media Storage", href: "/media", phone: false },
    { label: "Reputation", href: "/reputation", phone: false },
    { label: "Reporting", href: "/reporting", phone: false },
  ],
  // On a phone, Settings sits in the top bar so the bottom row stays at five.
  [{ label: "Settings", href: "/settings/appearance", match: "/settings", phone: false }],
];

const isActive = (pathname: string, item: Item) => {
  const base = item.match ?? item.href ?? "";
  // Tasks live under Contacts, the way people already know it.
  if (item.href === "/contacts" && pathname.startsWith("/tasks")) return true;
  return pathname === base || pathname.startsWith(`${base}/`);
};

/** On a phone: the built parts as a row of tabs along the bottom, in thumb reach. */
export function PhoneTabs() {
  const pathname = usePathname();
  const built = GROUPS.flat().filter((item) => item.href && item.phone !== false);
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-40 flex border-t border-white/10 bg-rail pb-[env(safe-area-inset-bottom)] text-rail-text md:hidden"
    >
      {built.map((item) => {
        const active = isActive(pathname, item);
        return (
          <Link
            key={item.label}
            href={item.href!}
            aria-current={active ? "page" : undefined}
            className={`flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center gap-1 px-1 text-[11px] font-medium ${
              active ? "text-white" : "text-rail-text/70"
            }`}
          >
            <span aria-hidden className={`h-1 w-8 rounded-full ${active ? "bg-accent" : "bg-transparent"}`} />
            <span className="max-w-full truncate">{item.short ?? item.label}</span>
          </Link>
        );
      })}
    </nav>
  );
}

export function Nav() {
  const pathname = usePathname();
  return (
    <nav aria-label="Main" className="hidden gap-1 text-sm md:flex md:flex-col">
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
            const active = isActive(pathname, item);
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
