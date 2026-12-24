/**
 * A still picture of the pipeline board, drawn with the app's own colors so it
 * follows light and dark. Made-up names only. One card, the new Facebook lead,
 * slides in once on load to show what the product does.
 */

type Card = { name: string; job: string; value: string; fresh?: boolean };

const COLUMNS: { stage: string; total: string; cards: Card[] }[] = [
  {
    stage: "New lead",
    total: "$12,000",
    cards: [
      { name: "Avery Sample", job: "Garage floor", value: "$4,200", fresh: true },
      { name: "Jordan Example", job: "Basement", value: "$7,800" },
    ],
  },
  {
    stage: "Estimate sent",
    total: "$8,000",
    cards: [
      { name: "Casey Demo", job: "Patio", value: "$2,900" },
      { name: "Riley Tester", job: "Workshop", value: "$5,100" },
    ],
  },
  {
    stage: "Job scheduled",
    total: "$6,400",
    cards: [{ name: "Morgan Lee", job: "3-car garage", value: "$6,400" }],
  },
];

export function PipelinePreview() {
  return (
    <div aria-hidden className="relative min-w-0 select-none pb-8">
      <div className="overflow-hidden rounded-2xl border border-line bg-surface p-3 pb-24 shadow-[0_30px_80px_-40px_rgb(0_0_0/0.6)] sm:p-4 sm:pb-24">
        <div className="mb-3 flex items-center justify-between px-1">
          <p className="text-[15px] font-bold tracking-tight">Jobs</p>
          <p className="text-xs text-muted">5 open jobs, $26,400</p>
        </div>
        <div className="grid grid-cols-[repeat(3,minmax(9.5rem,1fr))] gap-2.5 overflow-hidden">
          {COLUMNS.map((column) => (
            <div key={column.stage} className="flex flex-col gap-2 rounded-xl bg-background/60 p-2">
              <div className="flex items-baseline justify-between px-1 pt-0.5">
                <p className="text-[13px] font-semibold">{column.stage}</p>
                <p className="text-[11px] tabular-nums text-muted">{column.total}</p>
              </div>
              {column.cards.map((card) => (
                <div
                  key={card.name}
                  className={`rounded-lg border bg-background p-2.5 ${
                    card.fresh ? "landing-fresh border-accent/70" : "border-line"
                  }`}
                >
                  {card.fresh ? (
                    <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-accent">
                      <span className="size-1.5 rounded-full bg-accent" />
                      New from Facebook
                    </p>
                  ) : null}
                  <p className="text-[13px] font-semibold leading-5">{card.name}</p>
                  <p className="text-[12px] leading-5 text-muted">{card.job}</p>
                  <p className="mt-1 text-[12px] font-semibold tabular-nums">{card.value}</p>
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="landing-text absolute bottom-0 right-3 w-64 sm:right-8 rounded-2xl border border-line bg-background p-3 shadow-[0_20px_50px_-25px_rgb(0_0_0/0.7)] sm:left-8">
        <p className="text-[11px] font-semibold text-muted">Text to Avery Sample</p>
        <p className="mt-1.5 rounded-xl rounded-bl-sm bg-accent px-3 py-2 text-[13px] leading-5 text-on-accent">
          Hi Avery, thanks for reaching out! Does Thursday at 10 work for a free estimate?
        </p>
      </div>
    </div>
  );
}
