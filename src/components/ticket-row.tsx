import type { ReactNode } from "react";
import type { Id } from "@convex/_generated/dataModel";
import { TicketStatusDot } from "@/components/ticket-status-mark";
import { statusMeta } from "@/components/ticket-status";
import { toneText } from "@/components/ui/chip";
import { cn } from "@/lib/utils";
import type { TicketStatus } from "@/lib/types";

/** Rows divided by hairlines: one sheet on larger screens, flat on phones. */
export function TicketList({ children, className }: { children: ReactNode; className?: string }) {
  return <ul role="list" className={cn("ticket-surface divide-y divide-border/60 overflow-hidden",
    "max-sm:rounded-none max-sm:border-x-0 max-sm:border-border/60 max-sm:bg-transparent max-sm:bg-none max-sm:shadow-none", className)}>{children}</ul>;
}

/** Covers the nearest `relative` box, so the whole row or card opens the Ticket while the button keeps a short name. */
export const stretchedTarget = "rounded text-start after:absolute after:inset-0 after:content-[''] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring";

/**
 * One Ticket in a list, for staff, customers and the inbox: status mark and
 * title, one line of context, then the facts. `action` sits beside the row on
 * larger screens and beside the facts on phones.
 */
export function TicketRow({ as: Element = "div", id, status, statusLabel, statusHidden = false, title, label, describedBy, reference, trailing, excerpt, excerptId, note, facts, chips, time, action, emphasis = true, selected = false, onSelect }: {
  as?: "div" | "article";
  id: Id<"tickets">;
  /** Left out where the row reports an event instead of the Ticket's state. */
  status?: TicketStatus;
  statusLabel: string;
  /** Kept for screen readers only, where something in sight already says it. */
  statusHidden?: boolean;
  title: string;
  /** The accessible name of the button that opens the Ticket. */
  label: string;
  describedBy?: string;
  reference: string;
  /** One chip after the title. */
  trailing?: ReactNode;
  excerpt?: string;
  excerptId?: string;
  note?: ReactNode;
  facts?: ReactNode;
  /** Their own line on phones, beside the facts on larger screens. */
  chips?: ReactNode;
  /** Last in the row on larger screens, wherever the facts end. */
  time?: ReactNode;
  action?: ReactNode;
  /** Bold title. Off for updates that were already read. */
  emphasis?: boolean;
  selected?: boolean;
  onSelect: (id: Id<"tickets">) => void;
}) {
  return <Element data-ticket-row={id} className={cn("relative grid grid-cols-[minmax(8rem,1fr)_auto] items-center gap-x-2 px-1 py-2 transition-colors hover:bg-field/70 sm:grid-cols-[minmax(0,1fr)_auto] sm:px-3",
    selected && "bg-primary/10 shadow-[inset_3px_0_0_hsl(var(--primary))] hover:bg-primary/15 forced-colors:outline forced-colors:outline-2 forced-colors:-outline-offset-2 forced-colors:outline-[Highlight]")}>
    <div className={cn("col-span-2 flex min-w-0 items-start gap-2", action && "sm:col-span-1")}>
      {status && <TicketStatusDot status={status} className="mt-1" />}
      <div className="min-w-0 flex-1">
        <div className="flex min-w-0 flex-wrap items-start gap-x-2 gap-y-1">
          <button type="button" data-ticket-id={id} aria-label={label} aria-describedby={describedBy} aria-current={selected ? "true" : undefined}
            className={cn("min-w-0 flex-[1_1_10rem]", stretchedTarget)} onClick={() => onSelect(id)}>
            <span className={cn("line-clamp-2 text-sm leading-5 [overflow-wrap:anywhere] sm:line-clamp-1", emphasis ? "font-semibold" : "font-medium")}>{title}</span>
          </button>
          {trailing}
        </div>
        {excerpt && <p id={excerptId} data-ticket-excerpt className="line-clamp-1 text-control leading-5 text-muted-foreground [overflow-wrap:anywhere]">{excerpt}</p>}
        {note}
      </div>
    </div>
    {/* On phones this box dissolves, so chips take a line of their own and the facts share one with the action. */}
    <div className={cn("text-xs text-muted-foreground max-sm:contents sm:mt-0.5 sm:flex sm:min-w-0 sm:flex-wrap sm:items-center sm:gap-x-2.5 sm:gap-y-0.5", status && "sm:ps-5", !action && "sm:col-span-2")}>
      <div className={cn("mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-0.5 max-sm:order-2 sm:contents", status && "max-sm:ps-5", !action && "max-sm:col-span-2")}>
        <span className={cn("font-mono", action && "max-sm:-order-2")}>{reference}</span>
        <span data-status-label className={statusHidden ? "sr-only" : cn("font-medium", status && toneText[statusMeta(status).tone])}>{statusLabel}</span>
        {facts}
        {/* Beside an action the facts are narrow, so the short time joins the reference on the first line. */}
        {time && <span className={cn("sm:order-last sm:ms-auto", action ? "max-sm:-order-1" : "ms-auto")}>{time}</span>}
      </div>
      {chips && <div className={cn("min-w-0 max-sm:order-1 max-sm:col-span-2 max-sm:mt-1", status && "max-sm:ps-5")}>{chips}</div>}
    </div>
    {action && <div className="relative z-[1] flex min-w-0 justify-end max-sm:order-3 sm:col-start-2 sm:row-span-2 sm:row-start-1 sm:min-w-[9.5rem]">{action}</div>}
  </Element>;
}
