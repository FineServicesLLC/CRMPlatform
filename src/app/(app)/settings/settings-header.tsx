import Link from "next/link";

const TABS = [
  { label: "Business", href: "/settings/business" },
  { label: "Account", href: "/settings/account" },
  { label: "Team", href: "/settings/team" },
  { label: "Appearance", href: "/settings/appearance" },
  { label: "Custom fields", href: "/settings/custom-fields" },
  { label: "Integrations", href: "/settings/integrations" },
  { label: "Texting and email", href: "/settings/messaging" },
  { label: "Facebook leads", href: "/settings/facebook" },
  { label: "Import", href: "/settings/import" },
  { label: "Export", href: "/settings/export" },
  { label: "Demo account", href: "/settings/demo" },
  { label: "API access", href: "/settings/api" },
];

export function SettingsHeader({ active }: { active: string }) {
  return (
    <header className="flex flex-wrap items-end gap-x-6 gap-y-2 border-b border-line bg-background px-6 pt-4">
      <h1 className="text-lg font-semibold md:pb-3">Settings</h1>
      <div className="-mx-1 flex gap-1 overflow-x-auto pb-1 text-sm md:mx-0 md:gap-5 md:pb-0">
        {TABS.map((tab) => (
          <Link
            key={tab.href}
            href={tab.href}
            className={`whitespace-nowrap rounded-full px-3 py-1.5 md:rounded-none md:px-0 md:py-0 md:pb-3 ${tab.label === active ? "bg-accent/10 font-semibold text-accent md:border-b-2 md:border-accent md:bg-transparent md:font-medium" : "text-muted hover:text-foreground"}`}
          >
            {tab.label}
          </Link>
        ))}
      </div>
    </header>
  );
}
