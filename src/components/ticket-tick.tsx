import type { ReactNode } from "react";
import type { TicketSummary } from "../../shared/ticket-contracts";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { Choice } from "@/components/ui/choice";
import { useCopy } from "@/lib/i18n";
import { ticketTickCopy } from "./ticket-tick-copy";

/** The most Tickets changed in one press (convex/domain/many.ts). */
export const MAX_TICKED = 25;
export type Ticks = { ticked: ReadonlyMap<string, TicketSummary>; toggle: (item: TicketSummary) => void };

export function Tick({ ticks, item }: { ticks: Ticks; item: TicketSummary }) {
  const copy = useCopy(ticketTickCopy);
  const checked = ticks.ticked.has(item._id);
  // The box stays above the area a finger can hit around it.
  return <Choice className="touch-area relative z-[1] size-8 min-h-8 shrink-0 justify-center gap-0 [&>input]:relative [&>input]:z-[1]" aria-label={copy.tick(formatTicketNumber(item.ticketNumber, item.projectKey))}
    checked={checked} disabled={!checked && ticks.ticked.size >= MAX_TICKED} onChange={() => ticks.toggle(item)} />;
}

/** A row with its box beside it. */
export function Tickable({ ticks, item, children }: { ticks?: Ticks; item: TicketSummary; children: ReactNode }) {
  if (!ticks) return <>{children}</>;
  return <div className="flex items-start gap-0.5 transition-colors hover:bg-muted [&>:last-child]:min-w-0 [&>:last-child]:flex-1"><div className="pt-1"><Tick ticks={ticks} item={item} /></div>{children}</div>;
}
