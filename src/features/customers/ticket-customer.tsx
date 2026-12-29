import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/confirm";
import { Dialog, DialogFooter } from "@/components/ui/dialog";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { useUndoableChange } from "@/features/tickets/last-change-line";
import type { Ticket } from "@/lib/types";
import { errorCode } from "../../../shared/errors";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import { useCustomerActions, useCustomers, useWhoTicketIsFor } from "./adapters/customers";
import { CustomerPicker } from "./customer-picker";
import { useCustomersCopy, type customersCopy } from "./customers-copy";
import { customerArg, type Picked } from "./ticket-about";
import { useCustomerTask } from "./use-customer-task";

/** A Request whose price was written and approved, so its customer was asked. */
const wasAsked = ({ kind, needs = [] }: Pick<Ticket, "kind" | "needs">) => kind === "request" && !needs.includes("price") && !needs.includes("owner");
/** Why an Undo was refused, when something was said since. `priced`: the change took the price question or the yes, and it stays taken. */
export const undoRefused = (copy: typeof customersCopy.en, cause: unknown, { from, priced }: { from: string; priced: boolean }) =>
  errorCode(cause) !== "CUSTOMER_UNDO_UNAVAILABLE_SAID" ? undefined : [copy.undoSaid(from), priced && copy.priceAgain].filter(Boolean).join(" ");

/** Says who a Ticket is for. It decides who can read it, so another customer is asked about first. */
export function TicketCustomerDialog({ ticket, onClose, onShowCustomer }: {
  ticket: Pick<Ticket, "_id" | "projectId" | "projectKey" | "ticketNumber" | "version" | "customer" | "kind" | "needs">;
  onClose: () => void;
  onShowCustomer?: (businessId: Id<"businesses">) => void;
}) {
  const copy = useCustomersCopy();
  const who = useWhoTicketIsFor(ticket._id), customers = useCustomers(ticket.projectId)?.customers;
  const { choose, undoChoice } = useCustomerActions();
  const change = useUndoableChange(ticket);
  const { ask, prompt } = useConfirm();
  const { busy, error, run, clear } = useCustomerTask();
  const [mine, setMine] = useState<Picked | null>();
  const [typing, setTyping] = useState(false);
  const name = ticket.customer?.name ?? "";
  const now: Picked | null = who?.businessId ? {
    businessId: who.businessId, name,
    person: who.personId && ticket.customer?.person ? { personId: who.personId, name: ticket.customer.person } : undefined,
  } : null;
  // Somebody the backfill has not reached yet: the Ticket is theirs alone.
  const alone = Boolean(who?.personId && !who.businessId);
  const picked = mine === undefined ? now : mine;
  const same = mine === undefined || (mine ? mine.businessId !== undefined && mine.businessId === now?.businessId && mine.person?.personId === now.person?.personId : !now && !alone);
  const reads = !picked ? alone && mine === undefined ? copy.onlyReads(name) : copy.teamReads
    : !who?.restricted ? copy.allRead(picked.name) : picked.person ? copy.oneReads(picked.person.name) : copy.noneRead;
  const reference = formatTicketNumber(ticket.ticketNumber, ticket.projectKey);

  /** Something was said since, so giving it back asks first, as any other change does. */
  function refusedUndo(cause: unknown) {
    const text = undoRefused(copy, cause, { from: name, priced: wasAsked(ticket) && picked?.businessId !== now?.businessId });
    if (!text) return undefined;
    // Only while the Ticket is still on the screen.
    const opener = () => document.querySelector<HTMLElement>(`[data-customer-of="${ticket._id}"]`);
    return { text, ...(opener() ? { action: { label: copy.changeCustomer, onClick: () => opener()?.click() } } : {}) };
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    // Its first customer opens it to people as well, and the line above the buttons says to whom.
    if (same || (now || alone) && picked?.businessId !== now?.businessId && !await ask({
      title: picked ? copy.giveTitle(reference, picked.name) : copy.takeTitle(reference), description: `${reads} ${copy.takeBody(name)}`,
      confirmLabel: copy.changeCustomer, confirmVariant: "default",
    })) return;
    if (await run(() => change("customer", async () => {
      const done = await choose({ id: ticket._id, customer: picked && customerArg(picked), expectedVersion: ticket.version });
      return done.eventId ? { eventId: done.eventId, version: done.version } : null;
    }, ({ eventId, version }) => undoChoice({ eventId, expectedVersion: version }), refusedUndo))) onClose();
  }

  return <Dialog open onOpenChange={() => { if (!busy) onClose(); }} size="sm" title={copy.customer} description={reference}>
    {!who || !customers ? <Loading rows={2} /> : <form className="grid gap-3" onSubmit={event => void save(event)}>
      <CustomerPicker projectId={ticket.projectId} customers={customers} value={picked} label={copy.customer} withPerson disabled={busy} autoFocus onTyping={setTyping}
        onChange={next => { clear(); setMine(next); }} />
      <p role="status" className="text-xs text-muted-foreground">{!typing && reads}</p>
      {error && <Notice>{error}</Notice>}
      <DialogFooter>
        {now?.businessId && onShowCustomer && <Button type="button" variant="text" className="me-auto" disabled={busy} onClick={() => { onClose(); onShowCustomer(now.businessId!); }}>{copy.showCustomer}</Button>}
        {(picked || alone && mine === undefined) && <Button type="button" variant="outline" disabled={busy} onClick={() => { clear(); setMine(null); }}>{copy.noCustomer}</Button>}
        <Button busy={busy} disabled={same && !typing}>{copy.save}</Button>
      </DialogFooter>
    </form>}
    {prompt}
  </Dialog>;
}
