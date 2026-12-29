import type { ReactNode } from "react";
import { AgainMark } from "@/components/again-mark";
import { SameMark } from "@/features/same/same-mark";
import type { OpenTicket } from "@/components/staff-ticket-row";
import { TicketCustomerReply } from "@/components/ticket-customer-reply";
import { useTicketDue } from "@/components/ticket-due";
import { TicketCounts, TicketUpdated } from "@/components/ticket-facts";
import { stretchedTarget } from "@/components/ticket-row";
import { TicketRowAction, type MoveTicket } from "@/components/ticket-row-action";
import { TicketStepFacts } from "@/components/ticket-step-facts";
import { TicketTagList } from "@/components/ticket-tags";
import { TicketUrgency } from "@/components/ticket-urgency";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { TicketSummary } from "../../shared/ticket-contracts";
import { formatTicketNumber } from "../../shared/ticket-numbers";

/** A Ticket on the Board. The lane names its status; the description and dates stay in the Ticket. */
export function TicketCard({ item, onSelect, onMove, handle, busy = false, directMoves = false }: {
  item: TicketSummary;
  onSelect: OpenTicket;
  onMove?: MoveTicket;
  handle?: ReactNode;
  busy?: boolean;
  directMoves?: boolean;
}) {
  const { t } = useI18n();
  const reference = formatTicketNumber(item.ticketNumber, item.projectKey);
  const due = useTicketDue(item);
  return <article data-ticket-row={item._id} className="relative grid min-w-0 gap-0.5 px-1 pb-1 pt-2 transition-colors hover:bg-muted">
    <div className="flex min-w-0 items-start gap-1">
      <button type="button" data-ticket-id={item._id} className={cn("min-w-0 flex-1", stretchedTarget)}
        aria-label={`${t("viewTicket", { ticket: reference })} · ${item.title}`} onClick={() => onSelect(item._id)}>
        <span className="line-clamp-2 text-sm font-semibold leading-snug [overflow-wrap:anywhere]">{item.title}</span>
      </button>
      {handle && <div className="relative z-[1] -my-1 -me-1 shrink-0">{handle}</div>}
    </div>
    {/* The title comes first; everything else shares a line with the moves. */}
    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
      {item.customer && <span data-ticket-customer className="max-w-full truncate text-foreground">{item.customer.name}</span>}
      <span className="font-mono">{reference}</span>
      <TicketUpdated item={item} />
      {item.urgencyScore !== undefined && <TicketUrgency score={item.urgencyScore} />}
      <AgainMark times={item.cameBack} /><SameMark same={item.same} />
      {due}
      <TicketStepFacts item={item} />
      <TicketCustomerReply item={item} />
      <TicketTagList tags={item.tags ?? []} />
      <TicketCounts item={item} />
      <div className="relative z-[1] -me-1 ms-auto flex min-w-0 justify-end empty:hidden max-sm:-my-1">
        <TicketRowAction item={item} busy={busy} onMove={onMove} directMoves={directMoves} />
      </div>
    </div>
  </article>;
}
