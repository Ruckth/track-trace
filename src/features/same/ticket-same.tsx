/** On an open Ticket: the problem it shares, or the one quiet line that it looks like one. */
import { lazy, Suspense, useState } from "react";
import { Users } from "lucide-react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Loading } from "@/components/ui/loading";
import type { Ticket } from "@/lib/types";
import { useSameActions, useSameHint } from "./adapters/convex";
import { useSameCopy } from "./same-copy";

const SamePicker = lazy(() => import("./same-picker").then(module => ({ default: module.SamePicker })));
const SameDialog = lazy(() => import("./same-dialog").then(module => ({ default: module.SameDialog })));

export function TicketSame({ ticket, onOpenTicket }: { ticket: Ticket; onOpenTicket?: (id: Id<"tickets">) => void }) {
  const copy = useSameCopy();
  const archived = ticket.lifecycle === "archived";
  const [open, setOpen] = useState<Id<"sharedProblems"> | "pick">();
  const hint = useSameHint(ticket._id, !archived && !ticket.same && ticket.status === "new");
  const { join, leave } = useSameActions();
  async function add(sharedId: Id<"sharedProblems">) {
    try {
      const done = await join({ ticketId: ticket._id, with: { sharedId } });
      if (done.added.length) toast.success(copy.put, { action: { label: copy.undo, onClick: () => { void leave({ ticketIds: done.added }).catch(failure => toast.error(copy.say(failure))); } } });
    } catch (failure) { toast.error(copy.say(failure)); }
  }
  const shared = ticket.same;
  return <>
    <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 text-control text-muted-foreground empty:hidden">
      {shared ? <Button type="button" variant="ghost" size="sm" wrap className="min-w-0 px-1.5 text-start" aria-haspopup="dialog" onClick={() => setOpen(shared.id)}>
        <Users aria-hidden className="text-muted-foreground" /><span className="min-w-0 [overflow-wrap:anywhere]">{copy.sameProblem}: {shared.title} · {copy.customers(shared.customers)}</span>
      </Button> : !archived && <>
        {hint && <>
          <Button type="button" variant="ghost" size="sm" wrap className="min-w-0 px-1.5 text-start" aria-haspopup="dialog" onClick={() => setOpen(hint.id)}>
            <Users aria-hidden /><span className="min-w-0 [overflow-wrap:anywhere]">{copy.hint(hint.title)} {copy.customers(hint.customers)}</span>
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => void add(hint.id)}>{copy.add}</Button>
        </>}
        <Button type="button" variant="ghost" size="sm" className="px-1.5 text-muted-foreground" aria-haspopup="dialog" onClick={() => setOpen("pick")}>{copy.sameAs}</Button>
      </>}
    </div>
    {open === "pick" && <Dialog open onOpenChange={() => setOpen(undefined)} title={copy.sameAs} size="sm">
      <Suspense fallback={<Loading rows={3} />}><SamePicker ticketId={ticket._id} onDone={() => setOpen(undefined)} /></Suspense>
    </Dialog>}
    {open && open !== "pick" && <Suspense fallback={null}><SameDialog sharedId={open} onClose={() => setOpen(undefined)}
      onOpenTicket={onOpenTicket && (id => { setOpen(undefined); if (id !== ticket._id) onOpenTicket(id); })} /></Suspense>}
  </>;
}
