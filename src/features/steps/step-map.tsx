import { useState, type CSSProperties, type KeyboardEvent } from "react";
import { X } from "lucide-react";
import { StepMark, type ShownState } from "@/components/step-mark";
import { IconButton } from "@/components/ui/button";
import { useStepCopy } from "@/lib/step-copy";
import type { StepKind } from "../../../shared/ticket-steps";
import { shownState, type StepPart, type StepPlan, type TicketStep } from "./adapters/steps";
import "./step-map.css";

export type CellId = { part: string; step: string };
export const cellKey = ({ part, step }: CellId) => `${part}.${step}`;
export function findStep(plan: StepPlan, cell: CellId | null) {
  const part = cell && plan.parts.find(item => item.key === cell.part);
  const step = part && part.steps.find(item => item.key === cell.step);
  const kind = part && plan.kinds.find(item => item.key === part.kind);
  return part && step && kind ? { part, step, kind, label: kind.steps.find(item => item.key === step.key)?.name ?? step.key } : null;
}

/** Work that started cannot be skipped by a tap on the plan. */
const locked = (step: TicketStep) => step.state !== "todo" && step.state !== "skip";
/** Beyond this many steps a word no longer fits its square. */
const WORDS = 6;

type Actions = { mode: "view"; filter: ShownState | null; onOpen: (cell: CellId) => void }
  | { mode: "edit"; onSkip: (cell: CellId, skip: boolean) => void; onRemove: (part: StepPart) => void };

/** One table per kind of work: parts down the side, their steps across, one square with a mark each. */
export function StepMap({ plan, ...actions }: { plan: StepPlan } & Actions) {
  const used = plan.kinds.filter(kind => plan.parts.some(part => part.kind === kind.key));
  const most = Math.max(...used.map(kind => kind.steps.length), 5);
  const compact = most > WORDS ? "wide" : actions.mode === "edit" ? "pairs" : undefined;
  const filter = actions.mode === "view" ? actions.filter : null;
  return <div className="step-map" data-compact={compact} data-filter={filter ?? undefined}>
    {used.map(kind => <KindTable key={kind.key} kind={kind} parts={plan.parts.filter(part => part.kind === kind.key)} most={most} actions={actions} />)}
  </div>;
}

/** Tab stops once per table; the arrow keys move between its squares. */
function KindTable({ kind, parts, most, actions }: { kind: StepKind; parts: StepPart[]; most: number; actions: Actions }) {
  const s = useStepCopy();
  const [current, setCurrent] = useState("");
  const editing = actions.mode === "edit";
  const ids = parts.flatMap(part => [...(editing ? [`${part.key}!`] : []), ...part.steps.map(step => cellKey({ part: part.key, step: step.key }))]);
  const first = editing ? ids[1] : ids[0];
  const stop = ids.includes(current) ? current : first;

  function onKeyDown(event: KeyboardEvent<HTMLTableElement>) {
    const rows = [...event.currentTarget.tBodies[0].rows].map(row => [...row.querySelectorAll("button")]);
    const at = rows.findIndex(row => row.includes(event.target as HTMLButtonElement));
    if (at < 0) return;
    const column = rows[at].indexOf(event.target as HTMLButtonElement);
    const next = event.key === "ArrowRight" ? rows[at][column + 1] : event.key === "ArrowLeft" ? rows[at][column - 1]
      : event.key === "ArrowDown" ? rows[at + 1]?.[column] : event.key === "ArrowUp" ? rows[at - 1]?.[column]
      : event.key === "Home" ? rows[at][0] : event.key === "End" ? rows[at][rows[at].length - 1] : undefined;
    if (!["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    next?.focus();
  }

  return <div className="step-scroll">
    <table role="grid" aria-label={s.name(kind.name)} onKeyDown={onKeyDown}
      style={{ "--step-share": kind.steps.length / most, "--step-count": kind.steps.length } as CSSProperties}>
      <thead className="text-xs text-muted-foreground"><tr>
        <th scope="col" className="text-control text-foreground">{s.name(kind.name)}</th>
        {kind.steps.map(step => <th key={step.key} scope="col">{s.name(step.name)}</th>)}
      </tr></thead>
      <tbody>{parts.map(part => <tr key={part.key}>
        <th scope="row" className="text-control"><span className="flex min-w-0 items-center justify-between gap-1">
          <span className="line-clamp-2 min-w-0 leading-tight [overflow-wrap:anywhere]">{part.name}</span>
          {actions.mode === "edit" && <IconButton size="sm" label={s.remove(part.name)} className="relative text-muted-foreground max-sm:min-w-7 max-sm:w-7 max-sm:after:absolute max-sm:after:inset-y-0 max-sm:after:-left-[1.125rem] max-sm:after:right-0" tabIndex={stop === `${part.key}!` ? 0 : -1}
            onFocus={() => setCurrent(`${part.key}!`)} onClick={() => actions.onRemove(part)}><X aria-hidden /></IconButton>}
        </span></th>
        {kind.steps.map(({ key, name: label }) => {
          const step = part.steps.find(item => item.key === key);
          if (!step) return <td key={key} />;
          const cell = { part: part.key, step: key };
          const id = cellKey(cell);
          const fixed = editing && locked(step);
          const state = shownState(step);
          const word = editing && !fixed ? (step.state === "skip" ? s.skipped : s.needed) : s.state[state];
          return <td key={key}><button type="button" className="step-cell text-xs" data-cell={id} data-state={state} aria-disabled={fixed || undefined}
            data-hit={actions.mode === "view" && actions.filter === state ? "" : undefined} aria-label={s.cell(part.name, s.name(label), word)}
            tabIndex={stop === id ? 0 : -1} onFocus={() => setCurrent(id)}
            onClick={() => { if (actions.mode === "view") actions.onOpen(cell); else if (!fixed) actions.onSkip(cell, step.state !== "skip"); }}>
            <StepMark state={state} /><span aria-hidden className="step-word">{state === "asked" ? s.askedShort : s.state[state]}</span>
          </button></td>;
        })}
      </tr>)}</tbody>
    </table>
  </div>;
}
