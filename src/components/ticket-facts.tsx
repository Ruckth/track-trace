import { Images, StickyNote } from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { formatRelativeTime } from "@/lib/relative-time";
import { useStaffCopy } from "@/lib/staff-copy";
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
  const updated = formatRelativeTime(item.updatedAt, Date.now(), language);
  return <time className="whitespace-nowrap" dateTime={new Date(item.updatedAt).toISOString()}>
    <span aria-hidden>{updated}</span><span className="sr-only">{s.updated(updated)}</span>
  </time>;
}
