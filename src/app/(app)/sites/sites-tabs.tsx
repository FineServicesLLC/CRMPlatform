import Link from "next/link";

type Tab = "forms" | "quote" | "pages";

/** The Sites header with its tabs. */
export function SitesTabs({ current }: { current: Tab }) {
  const tab = (key: Tab, href: string, label: string) =>
    current === key ? (
      <span className="border-b-2 border-accent pb-3 font-medium text-accent">{label}</span>
    ) : (
      <Link href={href} className="pb-3 text-muted hover:text-foreground">
        {label}
      </Link>
    );
  return (
    <header className="flex flex-wrap items-end gap-x-6 gap-y-2 border-b border-line bg-background px-6 pt-4">
      <h1 className="pb-3 text-lg font-semibold">Sites</h1>
      <div className="flex gap-5 text-sm">
        {tab("pages", "/sites/pages", "Funnels")}
        {tab("forms", "/sites", "Forms")}
        {tab("quote", "/sites/quote", "Instant quote")}
        <span title="Coming soon" className="cursor-default pb-3 text-muted/60">
          Websites
        </span>
      </div>
    </header>
  );
}
