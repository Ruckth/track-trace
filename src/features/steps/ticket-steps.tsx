import { useEffect, useId, useRef, useState } from "react";
import { CircleCheck, Pencil, Undo2 } from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import { StepBar, StepMark, stepOrder } from "@/components/step-mark";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { Surface } from "@/components/ui/surface";
import { localizeError, useI18n } from "@/lib/i18n";
import { useStepCopy } from "@/lib/step-copy";
import type { Ticket } from "@/lib/types";
import { cn } from "@/lib/utils";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import type { StepState } from "../../../shared/ticket-steps";
import { settled, useTicketSteps, type StepPart, type StepPlan } from "./adapters/steps";
import { StepDetail } from "./step-detail";
import { StepEditor } from "./step-editor";
import { StepHistory } from "./step-history";
import { cellKey, findStep, StepMap, type CellId } from "./step-map";

/** The last change that can still be taken back. */
type Last = { eventId: Id<"ticketStepEvents">; text: string; part: string; step?: string; revision?: number };

/** Undo goes away as soon as anything else happened to that step. */
function canUndo(plan: StepPlan, last: Last) {
  if (last.step === undefined) return !plan.parts.some(part => part.key === last.part);
  return findStep(plan, { part: last.part, step: last.step })?.step.revision === last.revision;
}

/** Steps of a big Ticket: approve the plan, watch the map fill, change a step. Staff only. */
export function TicketSteps({ ticket }: { ticket: Ticket }) {
  const { t } = useI18n();
  const { s, name } = useStepCopy();
  const { plan, approve, edit, decide, undo } = useTicketSteps(ticket._id);
  const writable = ticket.lifecycle === "active" && ticket.status !== "done";
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState<CellId | null>(null);
  const [filter, setFilter] = useState<StepState | null>(null);
  const [last, setLast] = useState<Last | null>(null);
  const [error, setError] = useState("");
  // Quick taps on squares overlap, so count them: approval waits for the last one.
  const [pending, setPending] = useState(0);
  const busy = pending > 0;
  const section = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  const left = useRef<CellId | null>(null);
  const found = plan ? findStep(plan, open) : null;

  // Closing a step returns to the square it was opened from.
  useEffect(() => {
    if (open) { left.current = open; return; }
    const from = left.current;
    left.current = null;
    if (from) section.current?.querySelector<HTMLElement>(`[data-cell="${CSS.escape(cellKey(from))}"]`)?.focus({ preventScroll: true });
  }, [open]);

  async function run<T>(action: Promise<T>) {
    setError("");
    setPending(count => count + 1);
    const result = await settled(action);
    setPending(count => count - 1);
    if ("error" in result) { setError(localizeError(result.error, t)); return null; }
    return result;
  }

  async function approvePlan() {
    if (busy || !plan) return;
    if (await run(approve({ id: ticket._id, revision: plan.revision }))) heading.current?.focus({ preventScroll: true });
  }
  async function removePart(part: StepPart) {
    if (busy) return;
    const result = await run(edit({ id: ticket._id, edit: { kind: "remove", part: part.key } }));
    if (!result) return;
    if (result.value.eventId) setLast({ eventId: result.value.eventId, text: s.removed(part.name), part: part.key });
    heading.current?.focus({ preventScroll: true });
  }
  async function setState(state: StepState) {
    if (busy || !found || found.step.state === state) return;
    const { part, step, label } = found;
    const result = await run(decide({ id: ticket._id, part: part.key, step: step.key, revision: step.revision, decision: { kind: "set", state } }));
    if (result?.value.eventId) setLast({ eventId: result.value.eventId, text: s.cell(part.name, name(label), s.state[state]), part: part.key, step: step.key, revision: step.revision + 1 });
  }
  async function takeBack() {
    if (busy || !last) return;
    if (!await run(undo({ eventId: last.eventId }))) return;
    setLast(null);
    heading.current?.focus({ preventScroll: true });
  }

  const approved = plan ? plan.approvedAt !== null : false;
  const shown = writable && plan && last && canUndo(plan, last) ? last : null;
  const map = plan && plan.parts.length > 0 && <StepMap plan={plan} mode="view" filter={filter} onOpen={setOpen} />;

  return <Surface as="section" ref={section} aria-labelledby={headingId} data-slot="ticket-steps">
    <div className="step-box grid gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 ref={heading} id={headingId} tabIndex={-1} className="text-sm font-semibold outline-none">{s.steps}</h3>
        {plan && plan.total > 0 && approved && <>
          <StepBar counts={plan.counts} className="flex-1" />
          <span className="text-xs tabular-nums text-muted-foreground">{s.of(plan.counts.done, plan.total)}</span>
        </>}
      </div>
      {plan === undefined ? <Loading rows={2} />
        : writable && (!plan?.parts.length || !approved || editing)
          ? <StepEditor plan={plan} first={!approved} busy={busy} reference={formatTicketNumber(ticket.ticketNumber, ticket.projectKey)}
              onSkip={(cell, skip) => { void run(edit({ id: ticket._id, edit: { kind: "skip", ...cell, skip } })); }}
              onRemove={part => { void removePart(part); }}
              onAdd={async (part, of) => Boolean(await run(edit({ id: ticket._id, edit: { kind: "add", name: part, of } })))}
              onFinish={() => { if (!approved) { void approvePlan(); return; } setEditing(false); heading.current?.focus({ preventScroll: true }); }} />
          : !plan ? null
            : found ? <StepDetail key={cellKey({ part: found.part.key, step: found.step.key })} found={found} writable={writable && approved} onBack={() => setOpen(null)} onSet={state => { void setState(state); }} />
              : !writable ? <Disclosure title={s.all}>{map}</Disclosure>
                : <>
                  {plan.total > 0 && plan.counts.done === plan.total && <p className="flex items-center gap-1.5 text-sm font-medium"><CircleCheck aria-hidden className="size-4 text-tone-emerald" />{s.allDone(plan.total)}</p>}
                  <Legend plan={plan} filter={filter} onFilter={setFilter} />
                  {map}
                </>}
      {error && <Notice>{error}</Notice>}
      {(shown || (writable && approved && !editing && !found)) && <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span role="status" className="min-w-0 text-control text-muted-foreground">{shown?.text}</span>
        {shown && <Button type="button" size="sm" variant="ghost" aria-disabled={busy || undefined} onClick={() => { void takeBack(); }}><Undo2 aria-hidden />{s.undo}</Button>}
        {writable && approved && !editing && !found && <Button type="button" size="sm" variant="ghost" className="-me-2 ms-auto" onClick={() => { setFilter(null); setEditing(true); }}><Pencil aria-hidden />{s.edit}</Button>}
      </div>}
      {plan && <Disclosure lazy title={s.history} className="-mb-1 border-t border-border/60" bodyClassName="pb-1"><StepHistory id={ticket._id} /></Disclosure>}
    </div>
  </Surface>;
}

/** What each color means, how many there are, and one tap to find them. */
function Legend({ plan, filter, onFilter }: { plan: StepPlan; filter: StepState | null; onFilter: (state: StepState | null) => void }) {
  const { s } = useStepCopy();
  const skipped = plan.parts.reduce((sum, part) => sum + part.steps.filter(step => step.state === "skip").length, 0);
  const states = stepOrder.map(state => ({ state, count: state === "skip" ? skipped : plan.counts[state] })).filter(item => item.count > 0);
  return <div role="group" aria-label={s.show} className="-mx-2 -my-1 flex flex-wrap">
    {states.map(({ state, count }) => <button key={state} type="button" aria-pressed={filter === state}
      onClick={() => onFilter(filter === state ? null : state)}
      className={cn("inline-flex min-h-control-sm items-center gap-1.5 rounded-md px-2 text-xs transition-colors hover:bg-field focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        filter === state && "bg-primary/15 font-medium")}>
      <StepMark state={state} />{s.state[state]}<span className="tabular-nums text-muted-foreground">{count}</span>
    </button>)}
  </div>;
}
