import type { ReactNode } from "react";
import type { Id } from "@convex/_generated/dataModel";
import type { OpenTicket } from "@/components/staff-ticket-row";
import { TicketCustomerReply } from "@/components/ticket-customer-reply";
import { TicketCounts, TicketUpdated } from "@/components/ticket-facts";
import { stretchedTarget } from "@/components/ticket-row";
import { TicketRowAction } from "@/components/ticket-row-action";
import { TicketStepFacts } from "@/components/ticket-step-facts";
import { TicketTagList } from "@/components/ticket-tags";
import { TicketUrgency } from "@/components/ticket-urgency";
import { useI18n } from "@/lib/i18n";
import type { TicketStatus } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { TicketSummary } from "../../shared/ticket-contracts";
import { formatTicketNumber } from "../../shared/ticket-numbers";

/** A Ticket on the Board. The lane names its status; the description and dates stay in the Ticket. */
export function TicketCard({ item, onSelect, onMove, handle, busy = false, directMoves = false }: {
  item: TicketSummary;
  onSelect: OpenTicket;
  onMove?: (id: Id<"tickets">, status: TicketStatus) => void;
  handle?: ReactNode;
  busy?: boolean;
  directMoves?: boolean;
}) {
  const { t } = useI18n();
  const reference = formatTicketNumber(item.ticketNumber, item.projectKey);
  return <article data-ticket-row={item._id} className="relative grid min-w-0 gap-1.5 px-1 py-2.5 transition-colors hover:bg-muted">
    <div className="flex min-w-0 items-start gap-2">
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="font-mono text-xs leading-5 text-muted-foreground">{reference}</span>
        <TicketTagList tags={item.tags ?? []} />
      </div>
      <span className="shrink-0 text-xs leading-5 text-muted-foreground"><TicketUpdated item={item} /></span>
      {handle && <div className="relative z-[1] -my-1.5 -me-1.5 shrink-0">{handle}</div>}
    </div>
    <button type="button" data-ticket-id={item._id} className={cn("min-w-0", stretchedTarget)}
      aria-label={`${t("viewTicket", { ticket: reference })} · ${item.title}`} onClick={() => onSelect(item._id)}>
      <span className="line-clamp-2 text-sm font-semibold leading-snug [overflow-wrap:anywhere]">{item.title}</span>
    </button>
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      {item.urgencyScore !== undefined && <TicketUrgency score={item.urgencyScore} />}
      <TicketStepFacts item={item} />
      <TicketCustomerReply item={item} />
      <TicketCounts item={item} />
      <div className={cn("relative z-[1] ms-auto flex min-w-0 justify-end empty:hidden", directMoves && "w-full")}>
        <TicketRowAction item={item} busy={busy} onMove={onMove} directMoves={directMoves} />
      </div>
    </div>
  </article>;
}
