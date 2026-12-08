import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "More" };

// The parts that do not fit in the phone's bottom row.
const LINKS = [
  { href: "/tasks", label: "Tasks", detail: "Everything that needs doing" },
  { href: "/automation", label: "Automation", detail: "Workflows that follow up for you" },
  { href: "/payments", label: "Payments", detail: "Estimates, invoices and who has paid" },
  { href: "/marketing", label: "Marketing", detail: "Send one text or email to many contacts" },
  { href: "/reputation", label: "Reputation", detail: "Ask customers for reviews" },
  { href: "/memberships", label: "Memberships", detail: "Service plans and who is due to renew" },
  { href: "/ai-agents", label: "AI Agents", detail: "Helpers that draft replies for you" },
  { href: "/media", label: "Media Storage", detail: "Job photos and documents" },
  { href: "/reporting", label: "Reporting", detail: "Leads, sources and results" },
  { href: "/sites", label: "Sites", detail: "Lead forms you can share by link" },
  { href: "/launchpad", label: "Launchpad", detail: "What is set up and what is left" },
  { href: "/settings/appearance", label: "Settings", detail: "Light or dark, custom fields, Facebook, import and export" },
];

export default function MorePage() {
  return (
    <>
      <header className="border-b border-line bg-background px-6 py-3">
        <h1 className="text-lg font-semibold">More</h1>
      </header>
      <div className="flex-1 bg-surface p-4 md:p-6">
        <ul className="max-w-xl divide-y divide-line rounded-lg border border-line bg-background">
          {LINKS.map((link) => (
            <li key={link.href}>
              <Link href={link.href} className="flex items-center justify-between gap-3 p-4 hover:bg-surface">
                <span>
                  <span className="block text-sm font-semibold">{link.label}</span>
                  <span className="block text-xs text-muted">{link.detail}</span>
                </span>
                <span aria-hidden className="text-muted">
                  ›
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </>
  );
}
