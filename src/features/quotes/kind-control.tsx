import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuLabel, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useCopy } from "@/lib/i18n";
import type { Ticket } from "@/lib/types";
import { cn } from "@/lib/utils";
import { TICKET_KINDS, type TicketKind } from "../../../shared/request";
import { useIsOwner, useQuoteActions } from "./adapters/quotes";
import { quoteStaffCopy } from "./staff-copy";
import { useQuoteStep } from "./use-quote-step";

/** Problem or Request, among the facts under the title. */
export function KindControl({ ticket }: { ticket: Ticket }) {
  const copy = useCopy(quoteStaffCopy);
  const { setKind } = useQuoteActions();
  const { step, busy, error } = useQuoteStep(ticket);
  // A written price that both have not agreed to: only an Owner takes the start block away.
  const owner = useIsOwner();
  const locked = !owner && ticket.kind === "request" && !!ticket.needs && !ticket.needs.includes("price");
  const name = ticket.kind ? copy[ticket.kind] : copy.unset;
  return <>
    <DropdownMenu>
      <DropdownMenuTrigger aria-label={`${copy.kind} · ${name}`}
        render={<Button type="button" size="sm" variant="ghost" busy={busy} className={cn("px-1.5", !ticket.kind && "text-muted-foreground")} />}>{name}</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuRadioGroup value={ticket.kind ?? ""} onValueChange={value => {
          void step(copy.kindSaved, () => setKind({ id: ticket._id, kind: value as TicketKind, expectedVersion: ticket.version }));
        }}>
          <DropdownMenuLabel>{copy.kind}</DropdownMenuLabel>
          {TICKET_KINDS.map(kind => <DropdownMenuRadioItem key={kind} value={kind} closeOnClick disabled={locked && kind === "problem"}>{copy[kind]}</DropdownMenuRadioItem>)}
        </DropdownMenuRadioGroup>
        {locked && <p className="max-w-56 px-2 py-1.5 text-xs text-muted-foreground">{copy.ownerKeeps}</p>}
      </DropdownMenuContent>
    </DropdownMenu>
    {error && <span role="alert" className="text-sm text-destructive">{error}</span>}
  </>;
}
