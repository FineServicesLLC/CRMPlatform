import Link from "next/link";

const TABS: { label: string; href?: string }[] = [
  { label: "Smart Lists", href: "/contacts" },
  { label: "Bulk Actions" },
  { label: "Custom Fields", href: "/settings/custom-fields" },
  { label: "Tasks", href: "/tasks" },
  { label: "Companies" },
];

/** The Contacts title with its tabs. Tabs without a link are not built yet. */
export function SectionHeader({ active = "Smart Lists" }: { active?: string }) {
  return (
    <header className="flex flex-wrap items-end gap-x-6 gap-y-2 border-b border-line bg-background px-6 pt-4">
      <h1 className="pb-3 text-lg font-semibold">Contacts</h1>
      <div className="flex gap-5 overflow-x-auto text-sm">
        {TABS.map((tab) =>
          tab.href ? (
            <Link
              key={tab.label}
              href={tab.href}
              className={`whitespace-nowrap pb-3 ${tab.label === active ? "border-b-2 border-accent font-medium text-accent" : "text-muted hover:text-foreground"}`}
            >
              {tab.label}
            </Link>
          ) : (
            <span key={tab.label} title="Not built yet" className="cursor-default whitespace-nowrap pb-3 text-muted/60">
              {tab.label}
            </span>
          ),
        )}
      </div>
    </header>
  );
}
