import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useCopy } from "@/lib/i18n";
import type { Ticket } from "@/lib/types";
import { cn } from "@/lib/utils";
import { TICKET_KINDS, type TicketKind } from "../../../shared/request";
import { useQuoteActions } from "./adapters/quotes";
import { quoteStaffCopy } from "./staff-copy";
import { useQuoteStep } from "./use-quote-step";

/** Problem or Request, among the facts under the title. */
export function KindControl({ ticket }: { ticket: Ticket }) {
  const copy = useCopy(quoteStaffCopy);
  const { setKind } = useQuoteActions();
  const { step, busy, error } = useQuoteStep(ticket);
  const name = ticket.kind ? copy[ticket.kind] : copy.unset;
  return <>
    <DropdownMenu>
      <DropdownMenuTrigger aria-label={`${copy.kind} · ${name}`}
        render={<Button type="button" size="sm" variant="ghost" busy={busy} className={cn("px-1.5", !ticket.kind && "text-muted-foreground")} />}>{name}</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuLabel>{copy.kind}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={ticket.kind ?? ""} onValueChange={value => {
          void step(copy.kindSaved, () => setKind({ id: ticket._id, kind: value as TicketKind, expectedVersion: ticket.version }));
        }}>
          {TICKET_KINDS.map(kind => <DropdownMenuRadioItem key={kind} value={kind}>{copy[kind]}</DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
    {error && <span role="alert" className="text-sm text-destructive">{error}</span>}
  </>;
}
