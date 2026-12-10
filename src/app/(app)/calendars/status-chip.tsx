import { STATUS_LABELS, type AppointmentStatus } from "@/lib/calendar";

const TONE: Record<AppointmentStatus, string> = {
  confirmed: "bg-accent/10 text-accent",
  new: "bg-surface text-muted",
  showed: "bg-accent text-on-accent",
  noshow: "bg-danger/10 text-danger",
  cancelled: "bg-surface text-muted line-through",
  invalid: "bg-surface text-muted line-through",
};

export function StatusChip({ status }: { status: AppointmentStatus }) {
  return (
    <span className={`inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold ${TONE[status]}`}>
      {STATUS_LABELS[status]}
    </span>
  );
}
