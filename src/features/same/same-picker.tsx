import { useEffect, useState } from "react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { TicketStatusDot } from "@/components/ticket-status-mark";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { Rows } from "@/components/ui/section";
import { useSameActions, useSameOffers, type SameOffer } from "./adapters/convex";
import { useSameCopy } from "./same-copy";

/** Up to five that look alike, and a search. A person always chooses. */
export function SamePicker({ ticketId, sharedId, onDone }: {
  ticketId: Id<"tickets">;
  /** Adding to this one, so what is chosen joins it. */
  sharedId?: Id<"sharedProblems">;
  onDone: (sharedId: Id<"sharedProblems">) => void;
}) {
  const copy = useSameCopy();
  const [typed, setTyped] = useState(""), [search, setSearch] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), 300);
    return () => clearTimeout(timer);
  }, [typed]);
  const offers = useSameOffers(ticketId, search);
  const { join, leave } = useSameActions();
  const [busy, setBusy] = useState(false), [error, setError] = useState("");

  async function choose(offer: SameOffer) {
    setBusy(true);
    setError("");
    // Into a shared problem, what was chosen joins it; from a Ticket, the Ticket joins what was chosen.
    const args: Parameters<typeof join>[0] = !sharedId
      ? { ticketId, with: offer.kind === "shared" ? { sharedId: offer.sharedId } : { ticketId: offer.ticketId } }
      : { ticketId: offer.kind === "ticket" ? offer.ticketId : ticketId, with: { sharedId } };
    try {
      const done = await join(args);
      if (done.added.length) toast.success(copy.put, { action: { label: copy.undo, onClick: () => { void leave({ ticketIds: done.added }).catch(failure => toast.error(copy.say(failure))); } } });
      onDone(done.sharedId);
    } catch (failure) { setError(copy.say(failure)); }
    setBusy(false);
  }

  // Another shared problem cannot be poured into this one.
  const shown = sharedId ? offers?.filter(offer => offer.kind === "ticket") : offers;
  return <div className="space-y-2">
    <Field label={copy.search} labelHidden>
      <Input type="search" placeholder={copy.search} value={typed} maxLength={200} onChange={event => setTyped(event.target.value)} />
    </Field>
    {error && <Notice>{error}</Notice>}
    {shown === undefined ? <Loading rows={2} /> : !shown.length ? <p className="text-sm text-muted-foreground">{copy.nothing}</p> : <Rows>
      {shown.map(offer => <li key={offer.kind === "shared" ? offer.sharedId : offer.ticketId}>
        <Button type="button" variant="ghost" wrap disabled={busy} className="w-full justify-start gap-2 px-1.5 py-1.5 text-start" onClick={() => void choose(offer)}>
          {offer.kind === "shared" ? <><Chip tone="violet">{offer.customers ? copy.customers(offer.customers) : copy.sameProblem}</Chip><span className="min-w-0 [overflow-wrap:anywhere]">{offer.title}</span></>
            : <><TicketStatusDot status={offer.status} /><span className="shrink-0 text-xs tabular-nums text-muted-foreground">{offer.ref}</span><span className="min-w-0 [overflow-wrap:anywhere]">{offer.title}</span></>}
        </Button>
      </li>)}
    </Rows>}
  </div>;
}
