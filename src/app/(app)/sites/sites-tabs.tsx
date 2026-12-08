import Link from "next/link";

/** The Sites header with its tabs. */
export function SitesTabs({ current }: { current: "forms" | "quote" }) {
  const tab = (key: "forms" | "quote", href: string, label: string) =>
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
        {tab("forms", "/sites", "Forms")}
        {tab("quote", "/sites/quote", "Instant quote")}
        <span title="Not built yet" className="cursor-default pb-3 text-muted/60">
          Funnels
        </span>
        <span title="Not built yet" className="cursor-default pb-3 text-muted/60">
          Websites
        </span>
      </div>
    </header>
  );
}
