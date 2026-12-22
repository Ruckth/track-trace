import { useEffect, useRef } from "react";
import { ChevronLeft } from "lucide-react";
import { StepMark } from "@/components/step-mark";
import { Button } from "@/components/ui/button";
import { useStepCopy } from "@/lib/step-copy";
import { cn } from "@/lib/utils";
import { STEP_STATES, type StepState } from "../../../shared/ticket-steps";
import type { findStep } from "./step-map";

/** One step: what was said about it, and its state. */
export function StepDetail({ found, writable, onBack, onSet }: {
  found: NonNullable<ReturnType<typeof findStep>>;
  writable: boolean;
  onBack: () => void;
  onSet: (state: StepState) => void;
}) {
  const { s, name } = useStepCopy();
  const { part, step, label } = found;
  const title = `${part.name}, ${name(label)}`;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus({ preventScroll: true }); }, []);
  const words = [[s.question, step.question], [s.answer, step.answer], [s.note, step.note]] as const;
  return <div className="grid min-w-0 justify-items-start gap-2" onKeyDown={event => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onBack();
  }}>
    <Button type="button" size="sm" variant="ghost" className="-ms-2.5" onClick={onBack}><ChevronLeft aria-hidden />{s.all}</Button>
    <h4 ref={heading} tabIndex={-1} className="flex items-baseline gap-2 text-base font-semibold leading-snug outline-none">
      <StepMark state={step.state} />{title}</h4>
    {step.say && <p className="text-sm">{step.say}</p>}
    {words.some(([, text]) => text) && <dl className="grid gap-1 text-sm">
      {words.map(([term, text]) => text ? <div key={term} className="flex flex-wrap gap-x-2"><dt className="text-muted-foreground">{term}</dt><dd>{text}</dd></div> : null)}
    </dl>}
    {writable ? <div role="group" aria-label={title} className="grid w-full grid-cols-3 gap-1.5 sm:flex sm:flex-wrap">
      {STEP_STATES.map(state => <Button key={state} type="button" variant="outline" aria-pressed={step.state === state} onClick={() => onSet(state)}
        className={cn("max-sm:gap-1 max-sm:px-1 max-sm:text-xs sm:px-2.5", step.state === state && "border-primary/70 bg-primary/20 hover:bg-primary/20")}><StepMark state={state} />{s.state[state]}</Button>)}
    </div>
      : <p className="text-control text-muted-foreground">{s.state[step.state]}</p>}
  </div>;
}
