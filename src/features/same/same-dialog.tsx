/** A shared problem's page: who has it, how each stands, and what can be done for all. */
import { useState } from "react";
import { Pencil, Plus, X } from "lucide-react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { TicketStatusDot } from "@/components/ticket-status-mark";
import { statusMeta } from "@/components/ticket-status";
import { Button, IconButton } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { Rows } from "@/components/ui/section";
import { useI18n } from "@/lib/i18n";
import { SAME_TITLE } from "../../../shared/same";
import { useSameActions, useShared, type SharedTicket, type SharedView } from "./adapters/convex";
import { useSameCopy } from "./same-copy";
import { SamePicker } from "./same-picker";
import { SameCompose, SameSent, type ForAll } from "./same-send";

export function SameDialog({ sharedId, onClose, onOpenTicket }: { sharedId: Id<"sharedProblems">; onClose: () => void; onOpenTicket?: (id: Id<"tickets">) => void }) {
  const copy = useSameCopy();
  const view = useShared(sharedId);
  return <Dialog open onOpenChange={onClose} title={copy.sameProblem} mobileFullScreen>
    <div className="space-y-3 p-4">
      {view === undefined ? <Loading rows={4} /> : view === null ? <Notice>{copy.errors.SAME_GONE}</Notice> : <Page view={view} onOpenTicket={onOpenTicket} />}
    </div>
  </Dialog>;
}

function Page({ view, onOpenTicket }: { view: SharedView; onOpenTicket?: (id: Id<"tickets">) => void }) {
  const copy = useSameCopy(), { t } = useI18n();
  const { leave, rename, join } = useSameActions();
  const [title, setTitle] = useState<string>(), [adding, setAdding] = useState(false), [kind, setKind] = useState<ForAll>();
  const [error, setError] = useState("");
  const cameBack = view.tickets.filter(ticket => ticket.cameBack && !ticket.archived).length;
  const anchor = view.tickets.find(ticket => !ticket.archived);
  // Nothing goes to a resolved Ticket, so with none open there is nothing to do for all.
  const open = view.tickets.some(ticket => !ticket.archived && ticket.status !== "done");
  const run = (action: () => Promise<unknown>) => { setError(""); void action().catch(failure => setError(copy.say(failure))); };

  function takeOut(ticket: SharedTicket) {
    run(async () => {
      await leave({ ticketIds: [ticket.id] });
      toast.success(copy.takenOut(ticket.ref), { action: { label: copy.undo, onClick: () => { void join({ ticketId: ticket.id, with: { sharedId: view.id } }).catch(failure => toast.error(copy.say(failure))); } } });
    });
  }

  return <>
    <header className="space-y-0.5">
      {title === undefined ? <div className="flex items-start gap-1">
        <h3 className="min-w-0 flex-1 text-lg font-semibold leading-6 [overflow-wrap:anywhere]">{view.title}</h3>
        <IconButton size="sm" className="text-muted-foreground" label={copy.rename} onClick={() => setTitle(view.title)}><Pencil /></IconButton>
      </div> : <form className="flex flex-wrap gap-1.5" onSubmit={event => {
        event.preventDefault();
        run(async () => { await rename({ sharedId: view.id, title }); setTitle(undefined); });
      }}>
        <Input autoFocus aria-label={copy.titleLabel} className="min-w-0 flex-1 basis-48" value={title} maxLength={SAME_TITLE} onChange={event => setTitle(event.target.value)} />
        <Button type="submit" disabled={!title.trim()}>{copy.save}</Button>
        <Button type="button" variant="ghost" onClick={() => setTitle(undefined)}>{copy.cancel}</Button>
      </form>}
      <p className="text-sm text-muted-foreground">{[...(view.customers ? [copy.customers(view.customers)] : []), ...(view.unnamed ? [copy.noCustomer(view.unnamed)] : []),
        ...(cameBack ? [copy.cameBack(cameBack)] : [])].join(" · ")}</p>
    </header>
    {error && <Notice>{error}</Notice>}
    <Rows>
      {view.tickets.map(ticket => <li key={ticket.id} className="flex min-w-0 items-center gap-1">
        <Button type="button" variant="ghost" wrap disabled={!onOpenTicket} className="min-w-0 flex-1 justify-start gap-2 px-1 py-1.5 text-start disabled:opacity-100" onClick={() => onOpenTicket?.(ticket.id)}>
          <TicketStatusDot status={ticket.status} />
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-x-1.5 text-xs font-normal text-muted-foreground">
              <span className="tabular-nums">{ticket.ref}</span><span>{t(statusMeta(ticket.status).labelKey)}</span>
              {ticket.cameBack && <Chip tone="amber">{copy.back1}</Chip>}
              {ticket.restricted && <Chip tone="red">{copy.restricted}</Chip>}
              {ticket.archived && <Chip>{copy.archived}</Chip>}
            </span>
            <span className="block [overflow-wrap:anywhere]">{ticket.customer ?? copy.noOwn}<span className="font-normal text-muted-foreground"> · {ticket.title}</span></span>
          </span>
        </Button>
        <IconButton size="sm" className="text-muted-foreground" label={copy.takeOut(ticket.ref)} onClick={() => takeOut(ticket)}><X /></IconButton>
      </li>)}
    </Rows>
    {view.send && !kind && <SameSent view={view} />}
    {kind ? <SameCompose key={kind} view={view} kind={kind} onClose={() => setKind(undefined)} />
      : adding && anchor ? <div className="space-y-2">
        <SamePicker ticketId={anchor.id} sharedId={view.id} onDone={() => setAdding(false)} />
        <Button type="button" variant="ghost" onClick={() => setAdding(false)}>{copy.back}</Button>
      </div> : <div className="flex flex-wrap gap-1.5">
        {anchor && <>
          {open && (["reply", "day", "fixed"] as const).map(next => <Button key={next} type="button" variant={next === "fixed" ? "default" : "outline"} onClick={() => setKind(next)}>{copy[next]}</Button>)}
          <Button type="button" variant="ghost" onClick={() => setAdding(true)}><Plus aria-hidden />{copy.addTicket}</Button>
        </>}
      </div>}
  </>;
}
