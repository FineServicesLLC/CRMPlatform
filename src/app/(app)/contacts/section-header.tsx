import Link from "next/link";

const TABS = ["Smart Lists", "Bulk Actions", "Custom Fields", "Tasks", "Companies"];

/** The Contacts title with its tabs. Only the first tab is built so far. */
export function SectionHeader() {
  return (
    <header className="flex flex-wrap items-end gap-x-6 gap-y-2 border-b border-line bg-background px-6 pt-4">
      <h1 className="pb-3 text-lg font-semibold">Contacts</h1>
      <div className="flex gap-5 overflow-x-auto text-sm">
        {TABS.map((tab, index) =>
          index === 0 ? (
            <Link key={tab} href="/contacts" className="whitespace-nowrap border-b-2 border-accent pb-3 font-medium text-accent">
              {tab}
            </Link>
          ) : (
            <span key={tab} title="Not built yet" className="cursor-default whitespace-nowrap pb-3 text-muted/60">
              {tab}
            </span>
          ),
        )}
      </div>
    </header>
  );
}
