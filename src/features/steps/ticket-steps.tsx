import { useEffect, useId, useRef, useState } from "react";
import { Clock, CircleCheck, Pencil, Undo2 } from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import { StepBar, StepMark, stepOrder, type ShownState } from "@/components/step-mark";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/disclosure";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { Segmented } from "@/components/ui/segmented";
import { Surface } from "@/components/ui/surface";
import { localizeError, useI18n } from "@/lib/i18n";
import { useStepCopy } from "@/lib/step-copy";
import type { Ticket } from "@/lib/types";
import { cn } from "@/lib/utils";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import type { StepState } from "../../../shared/ticket-steps";
import { settled, shownState, useTicketSteps, withCustomer, type StepDecision, type StepPart, type StepPlan } from "./adapters/steps";
import { StepDetail } from "./step-detail";
import { StepEditor } from "./step-editor";
import { StepHistory } from "./step-history";
import { cellKey, findStep, StepMap, type CellId } from "./step-map";
import { StepPanel } from "./step-panel";

/** The last change that can still be taken back. */
type Last = { eventId: Id<"ticketStepEvents">; text: string; part: string; step?: string; revision?: number; waited?: boolean; asked?: boolean };

/** The line beside Undo names an answer; it does not repeat a long one. */
const brief = (words: string) => words.length > 60 ? `${Array.from(words).slice(0, 59).join("")}…` : words;

/** Undo goes away as soon as anything else happened to that step. */
function canUndo(plan: StepPlan, last: Last) {
  if (last.step === undefined) return !plan.parts.some(part => part.key === last.part);
  const step = findStep(plan, { part: last.part, step: last.step })?.step;
  // A question can be taken back until the customer answers it.
  return step?.revision === last.revision && (!last.asked || withCustomer(step!));
}

/** What waits for staff: questions first, then checks, in plan order. Steps put off come last. */
function waiting(plan: StepPlan, later: readonly string[]) {
  const rank = ({ key, state }: { key: string; state: StepState }) => (later.indexOf(key) + 1) * 2 + Number(state === "check");
  return plan.parts.flatMap(part => part.steps.filter(step => (step.state === "stuck" && !withCustomer(step)) || step.state === "check")
    .map(step => ({ part: part.key, step: step.key, key: cellKey({ part: part.key, step: step.key }), state: step.state })))
    .sort((a, b) => rank(a) - rank(b));
}

/** Steps of a big Ticket: approve the plan, answer what waits, watch the map fill. Staff only. */
export function TicketSteps({ ticket }: { ticket: Ticket }) {
  const { t } = useI18n();
  const s = useStepCopy();
  const { plan, approve, edit, decide, undo } = useTicketSteps(ticket._id);
  const writable = ticket.lifecycle === "active" && ticket.status !== "done";
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState<CellId | null>(null);
  const [filter, setFilter] = useState<ShownState | null>(null);
  const [view, setView] = useState<"needs" | "all">("needs");
  const [later, setLater] = useState<string[]>([]);
  // The step on screen stays until staff decide it or put it off, whatever the agent sends meanwhile.
  const [held, setHeld] = useState("");
  // Each move staff make takes the focus once. Opening the Ticket and live updates never do.
  const [move, setMove] = useState(0);
  const follow = () => setMove(count => count + 1);
  const [last, setLast] = useState<Last | null>(null);
  const [error, setError] = useState("");
  // Quick taps on squares overlap, so count them: approval waits for the last one.
  const [pending, setPending] = useState(0);
  const busy = pending > 0;
  const section = useRef<HTMLElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const headingId = useId();
  const left = useRef<CellId | null>(null);
  const removing = useRef("");
  const found = plan ? findStep(plan, open) : null;

  // Closing a step returns to the square it was opened from.
  useEffect(() => {
    if (open) { left.current = open; return; }
    const from = left.current;
    left.current = null;
    if (from) section.current?.querySelector<HTMLElement>(`[data-cell="${CSS.escape(cellKey(from))}"]`)?.focus({ preventScroll: true });
  }, [open]);

  // The next step to look at, or the title when nothing is left.
  useEffect(() => {
    if (move) (section.current?.querySelector<HTMLElement>("[data-step-heading]") ?? heading.current)?.focus({ preventScroll: true });
  }, [move]);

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
    // A square may still be saving; only a second tap on the same part is ignored.
    if (removing.current === part.key) return;
    removing.current = part.key;
    const result = await run(edit({ id: ticket._id, edit: { kind: "remove", part: part.key } }));
    removing.current = "";
    if (!result) return;
    if (result.value.eventId) setLast({ eventId: result.value.eventId, text: s.removed(part.name), part: part.key });
    heading.current?.focus({ preventScroll: true });
  }
  async function decideStep(target: NonNullable<ReturnType<typeof findStep>>, decision: StepDecision) {
    if (busy) return;
    const { part, step, label } = target;
    const title = `${part.name}, ${s.name(label)}`;
    const result = await run(decide({ id: ticket._id, part: part.key, step: step.key, revision: step.revision, decision }));
    if (!result?.value.eventId) return;
    const text = decision.kind === "back" ? s.sentBackNow(title) : decision.kind === "answer" ? s.answeredNow(title, brief(decision.answer))
      : decision.kind === "ask" ? s.askedNow(title) : decision.kind === "customer" ? s.answeredNow(title, brief(step.ask?.state === "answered" ? step.ask.said : ""))
      : s.cell(part.name, s.name(label), s.state[decision.kind === "ok" ? "done" : decision.state]);
    setLast({ eventId: result.value.eventId, text, part: part.key, step: step.key, revision: step.revision + 1, waited: step.state === "check" || (step.state === "stuck" && !withCustomer(step)), asked: decision.kind === "ask" });
    setLater(keys => keys.filter(key => key !== cellKey({ part: part.key, step: step.key })));
    // A state picked by hand keeps the focus on its button.
    if (decision.kind !== "set") follow();
  }
  async function takeBack() {
    if (busy || !last) return;
    if (!await run(undo({ eventId: last.eventId }))) return;
    setLast(null);
    // A step that waits again is the one to look at.
    if (last.waited && !open) {
      setHeld(cellKey({ part: last.part, step: last.step! }));
      setView("needs");
      follow();
    } else heading.current?.focus({ preventScroll: true });
  }

  const approved = plan ? plan.approvedAt !== null : false;
  const needs = plan && approved && writable ? waiting(plan, later) : [];
  const current = needs.find(item => item.key === held) ?? needs[0];
  if (view === "needs" && current && current.key !== held) setHeld(current.key);
  // Nothing waits, so staff look at the map. Something new lights up its tab and leaves the map in place.
  if (plan && !current && view === "needs") setView("all");
  const first = plan && current ? findStep(plan, current) : null;
  const answering = !open && !editing && view === "needs" && first;
  const shown = writable && plan && last && canUndo(plan, last) ? last : null;
  const askable = Boolean(ticket.hasCustomerOwner);
  const asked = plan ? plan.parts.reduce((sum, part) => sum + part.steps.filter(withCustomer).length, 0) : 0;
  const map = plan && plan.parts.length > 0 && <StepMap plan={plan} mode="view" filter={filter} onOpen={cell => { setOpen(cell); follow(); }} />;

  return <Surface as="section" ref={section} aria-labelledby={headingId} data-slot="ticket-steps">
    <div className="step-box grid gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 ref={heading} id={headingId} tabIndex={-1} className="text-sm font-semibold outline-none">{s.steps}</h3>
        {plan && plan.total > 0 && approved && <>
          <StepBar counts={{ ...plan.counts, stuck: plan.counts.stuck - asked, asked }} className="flex-1" />
          <span className="text-xs tabular-nums text-muted-foreground">{s.of(plan.counts.done, plan.total)}</span>
        </>}
      </div>
      {needs.length > 0 && !editing && !open && <Segmented className="justify-self-start max-sm:w-full" fill label={s.steps} value={view} onChange={next => { setView(next); setHeld(""); setFilter(null); }}
        options={[{ value: "needs", label: s.needsYou, icon: <><span className="min-w-5 rounded-full bg-primary px-1.5 text-center text-xs font-semibold leading-5 tabular-nums text-primary-foreground">{needs.length}</span>{" "}</> },
          { value: "all", label: s.all }]} />}
      {plan === undefined ? <Loading rows={2} />
        : writable && (!plan?.parts.length || !approved || editing)
          ? <StepEditor plan={plan} first={!approved} busy={busy} reference={formatTicketNumber(ticket.ticketNumber, ticket.projectKey)}
              onSkip={(cell, skip) => { void run(edit({ id: ticket._id, edit: { kind: "skip", ...cell, skip } })); }}
              onRemove={part => { void removePart(part); }}
              onAdd={async (part, of) => Boolean(await run(edit({ id: ticket._id, edit: { kind: "add", name: part, of } })))}
              onFinish={() => { if (!approved) { void approvePlan(); return; } setEditing(false); heading.current?.focus({ preventScroll: true }); }} />
          : !plan ? null
            : found ? <StepDetail key={cellKey({ part: found.part.key, step: found.step.key })} ticketId={ticket._id} found={found} writable={writable && approved} askable={askable} busy={busy}
              onBack={() => setOpen(null)} onDecide={decision => { void decideStep(found, decision); }} />
            : answering ? <StepPanel key={`${current.key}:${current.state}`} ticketId={ticket._id} found={first} writable askable={askable} busy={busy}
              extra={needs.length > 1 && <Button type="button" variant="ghost" className="ms-auto" onClick={() => { setLast(null); setHeld(""); setLater(keys => [...keys.filter(key => key !== current.key), current.key]); follow(); }}><Clock aria-hidden className="max-sm:hidden" />{s.later}</Button>}
              onDecide={decision => { void decideStep(first, decision); }} />
              : !writable ? <Disclosure title={s.all}>{map}</Disclosure>
                : <>
                  {plan.total > 0 && plan.counts.done === plan.total && <p className="flex items-center gap-1.5 text-sm font-medium"><CircleCheck aria-hidden className="size-4 text-tone-emerald" />{s.allDone(plan.total)}</p>}
                  <Legend plan={plan} filter={filter} onFilter={setFilter} />
                  {map}
                </>}
      {error && <Notice>{error}</Notice>}
      {(shown || (writable && approved && !editing && !found && !answering)) && <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span role="status" className="min-w-0 text-control text-muted-foreground">{shown?.text}</span>
        {shown && <Button type="button" size="sm" variant="ghost" aria-disabled={busy || undefined} onClick={() => { void takeBack(); }}><Undo2 aria-hidden />{s.undo}</Button>}
        {writable && approved && !editing && !found && !answering && <Button type="button" size="sm" variant="ghost" className="-me-2 ms-auto" onClick={() => { setFilter(null); setEditing(true); }}><Pencil aria-hidden />{s.edit}</Button>}
      </div>}
      {plan && <Disclosure lazy title={s.history} className="-mb-1 border-t border-border/60" bodyClassName="pb-1"><StepHistory id={ticket._id} /></Disclosure>}
    </div>
  </Surface>;
}

/** What each color means, how many there are, and one tap to find them. */
function Legend({ plan, filter, onFilter }: { plan: StepPlan; filter: ShownState | null; onFilter: (state: ShownState | null) => void }) {
  const s = useStepCopy();
  const shown = plan.parts.flatMap(part => part.steps.map(shownState));
  const states = stepOrder.map(state => ({ state, count: shown.filter(item => item === state).length })).filter(item => item.count > 0);
  return <div role="group" aria-label={s.show} className="-mx-2 -my-1 flex flex-wrap">
    {states.map(({ state, count }) => <button key={state} type="button" aria-pressed={filter === state}
      onClick={() => onFilter(filter === state ? null : state)}
      className={cn("inline-flex min-h-control-sm items-center gap-1.5 rounded-md px-2 text-xs transition-colors hover:bg-field focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        filter === state && "chosen-line font-semibold")}>
      <StepMark state={state} /><span data-label={s.state[state]} className="steady-label">{s.state[state]}</span> <span className="tabular-nums text-muted-foreground">{count}</span>
    </button>)}
  </div>;
}
