import type { Metadata } from "next";
import Link from "next/link";
import { Icon } from "@/components/icons";
import { signOutAction } from "../../(auth)/actions";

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
  { href: "/settings/team", label: "Team", detail: "Add team members and choose what they can do" },
  { href: "/settings/account", label: "Account", detail: "Your sign-in, or delete your account" },
  { href: "/settings/appearance", label: "Settings", detail: "Business name, team, light or dark, custom fields, Facebook, import and export" },
];

export default function MorePage() {
  return (
    <>
      <header className="border-b border-line bg-background px-6 py-3">
        <h1 className="text-lg font-semibold">More</h1>
      </header>
      <div className="flex flex-1 flex-col gap-6 bg-surface p-4 md:p-6">
        <ul className="max-w-xl overflow-hidden rounded-lg bg-background md:border md:border-line">
          {LINKS.map((link) => (
            <li key={link.href} className="border-t border-line first:border-t-0 md:ml-0">
              <Link href={link.href} className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 hover:bg-surface">
                <span className="min-w-0">
                  <span className="block font-medium md:text-sm md:font-semibold">{link.label}</span>
                  <span className="block text-sm text-muted md:text-xs">{link.detail}</span>
                </span>
                <Icon name="chevron" size={18} strokeWidth={2.2} className="shrink-0 text-muted" />
              </Link>
            </li>
          ))}
        </ul>
        {/* On a larger screen, Sign out sits at the foot of the side menu. */}
        <form action={signOutAction} className="max-w-xl md:hidden">
          <button type="submit" className="flex min-h-12 w-full items-center justify-center rounded-lg bg-background font-medium text-danger">
            Sign out
          </button>
        </form>
      </div>
    </>
  );
}
