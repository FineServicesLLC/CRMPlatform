import Link from "next/link";

const TABS: { label: string; href?: string }[] = [
  { label: "Opportunities", href: "/opportunities" },
  { label: "Forecast" },
  { label: "Pipelines", href: "/opportunities/pipelines" },
  { label: "Bulk Actions" },
];

export function SectionHeader({ active = "Opportunities" }: { active?: string }) {
  return (
    <header className="flex flex-wrap items-end gap-x-6 gap-y-2 border-b border-line bg-background px-6 pt-4">
      <h1 className="text-lg font-semibold md:pb-3">
        <span className="md:hidden">Pipeline</span>
        <span className="hidden md:inline">Opportunities</span>
      </h1>
      <div className="-mx-1 flex gap-1 overflow-x-auto pb-1 text-sm md:mx-0 md:gap-5 md:pb-0">
        {TABS.map((tab) =>
          tab.href ? (
            <Link
              key={tab.label}
              href={tab.href}
              className={`whitespace-nowrap rounded-full px-3 py-1.5 md:rounded-none md:px-0 md:py-0 md:pb-3 ${tab.label === active ? "bg-accent/10 font-semibold text-accent md:border-b-2 md:border-accent md:bg-transparent md:font-medium" : "text-muted hover:text-foreground"}`}
            >
              {tab.label}
            </Link>
          ) : (
            <span key={tab.label} title="Not built yet" className="hidden cursor-default whitespace-nowrap pb-3 text-muted/60 md:inline">
              {tab.label}
            </span>
          ),
        )}
      </div>
    </header>
  );
}
