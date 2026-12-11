import Link from "next/link";

const TABS = [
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
      <h1 className="pb-3 text-lg font-semibold">Settings</h1>
      <div className="flex gap-5 overflow-x-auto text-sm">
        {TABS.map((tab) => (
          <Link
            key={tab.href}
            href={tab.href}
            className={`whitespace-nowrap pb-3 ${tab.label === active ? "border-b-2 border-accent font-medium text-accent" : "text-muted hover:text-foreground"}`}
          >
            {tab.label}
          </Link>
        ))}
      </div>
    </header>
  );
}
