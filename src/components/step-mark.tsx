import type { ReactNode } from "react";
import { toneText } from "@/components/ui/chip";
import { cn } from "@/lib/utils";
import type { StepCounts, StepState } from "../../shared/ticket-steps";

const ring = <circle cx="6" cy="6" r="4.75" fill="none" stroke="currentColor" strokeWidth="1.5" />;
const disc = <circle cx="6" cy="6" r="5.5" fill="currentColor" />;
/** Lines inside a filled mark take the color behind it. The map sets it for its solid squares. */
const knock = "var(--step-knock, Canvas)";
/** What a square shows: the stored state, or that the customer has the question. */
export type ShownState = StepState | "asked";
const shapes: Record<ShownState, ReactNode> = {
  done: <>{disc}<path d="M3.5 6.2 5.2 7.9 8.5 4.4" fill="none" stroke={knock} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" /></>,
  in_progress: <>{ring}<path d="M6 1.25a4.75 4.75 0 0 0 0 9.5z" fill="currentColor" /></>,
  check: <>{ring}<circle cx="6" cy="6" r="2" fill="currentColor" /></>,
  stuck: <>{disc}<path d="M6 3v3.4M6 8.7v.1" fill="none" stroke={knock} strokeWidth="1.7" strokeLinecap="round" /></>,
  asked: <>{ring}<path d="M6 3.4V6.1l1.8 1.1" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" /></>,
  todo: ring,
  skip: <path d="M2.5 6h7" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />,
};
const colors: Record<ShownState, string> = {
  done: toneText.emerald, in_progress: toneText.amber, check: toneText.violet, stuck: toneText.red, asked: toneText.sky, todo: toneText.neutral, skip: toneText.neutral,
};

/** One shape per step state, so it reads without color. Decorative: write the state beside it or in the accessible name. */
export function StepMark({ state, className }: { state: ShownState; className?: string }) {
  return <svg viewBox="0 0 12 12" width="12" height="12" aria-hidden="true" focusable="false" data-step-mark={state}
    className={cn("size-3 shrink-0", colors[state], className)}>{shapes[state]}</svg>;
}

/** Work that is finished first, so the bar fills from the start. */
export const stepOrder = ["done", "in_progress", "check", "stuck", "asked", "todo", "skip"] as const satisfies readonly ShownState[];
const fills = { done: "bg-step-done", in_progress: "bg-step-in-progress", check: "bg-step-check", stuck: "bg-step-stuck", asked: "bg-step-asked", todo: "bg-foreground/15" } as const;

/** How far the work is, one colored length per state. Decorative: write the numbers beside it. */
export function StepBar({ counts, className }: { counts: StepCounts & { asked?: number }; className?: string }) {
  return <div aria-hidden className={cn("flex h-2 min-w-12 gap-0.5 overflow-hidden rounded-sm", className)}>
    {(Object.keys(fills) as Array<keyof typeof fills>).filter(state => counts[state]).map(state =>
      <span key={state} className={cn("min-w-1 rounded-[2px] border border-transparent transition-[flex-grow] duration-300 motion-reduce:transition-none", fills[state])} style={{ flex: `${counts[state]} 1 0` }} />)}
  </div>;
}
