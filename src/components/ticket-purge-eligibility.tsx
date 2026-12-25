import { ShieldAlert } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { purgeEligibility } from "@/lib/kanban-board";
import { useStaffCopy } from "@/lib/staff-copy";

/**
 * How long an archived Ticket is kept for certain. Never a deletion deadline: restore stays available until a purge job claims it.
 * The exact minute is in the hint.
 */
export function TicketPurgeEligibility({ archivedAt, blocked, now = Date.now() }: { archivedAt?: number; blocked?: boolean; now?: number }) {
  const { formatDate, formatDay } = useI18n();
  const s = useStaffCopy();
  if (blocked) return <span className="flex items-start gap-1 text-xs font-medium text-tone-amber">
    <ShieldAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" />{s.purgeBlocked}
  </span>;
  const eligibility = purgeEligibility(archivedAt, now);
  if (eligibility.state === "future") return <time className="text-xs text-muted-foreground" dateTime={new Date(eligibility.from).toISOString()}
    title={formatDate(eligibility.from)}>{s.purgeFrom(formatDay(eligibility.from))}</time>;
  return <span className="text-xs text-muted-foreground">{eligibility.state === "unknown" ? s.purgeUnknown : s.purgeNow}</span>;
}
