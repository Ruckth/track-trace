import { Images, StickyNote } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { formatRelativeTime } from "@/lib/relative-time";
import { useStaffCopy } from "@/lib/staff-copy";
import { useMinute } from "@/lib/use-minute";
import type { TicketSummary } from "../../shared/ticket-contracts";

/** File and note counts, as staff rows and Board cards show them. */
export function TicketCounts({ item }: { item: TicketSummary }) {
  const s = useStaffCopy();
  return <>
    {item.mediaCount > 0 && <span className="inline-flex items-center gap-1 tabular-nums">
      <Images aria-hidden className="size-3.5" /><span aria-hidden>{item.mediaCount}</span><span className="sr-only">{s.files(item.mediaCount)}</span>
    </span>}
    {item.annotationCount > 0 && <span className="inline-flex items-center gap-1 tabular-nums">
      <StickyNote aria-hidden className="size-3.5" /><span aria-hidden>{item.annotationCount}</span><span className="sr-only">{s.notes(item.annotationCount)}</span>
    </span>}
  </>;
}

/** How long ago the Ticket last changed. */
export function TicketUpdated({ item }: { item: TicketSummary }) {
  const { language } = useI18n();
  const s = useStaffCopy();
  const now = useMinute();
  return <time className="whitespace-nowrap" dateTime={new Date(item.updatedAt).toISOString()}>
    <span aria-hidden>{formatRelativeTime(item.updatedAt, now, language, "narrow")}</span>
    <span className="sr-only">{s.updated(formatRelativeTime(item.updatedAt, now, language))}</span>
  </time>;
}
