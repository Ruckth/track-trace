import { useState, type ComponentProps } from "react";
import { ChevronLeft } from "lucide-react";
import { StepMark } from "@/components/step-mark";
import { Button } from "@/components/ui/button";
import { useStepCopy } from "@/lib/step-copy";
import { cn } from "@/lib/utils";
import { STEP_STATES, type StepState } from "../../../shared/ticket-steps";
import { StepPanel } from "./step-panel";

/** One step opened from the map: its panel, and any other state by hand. */
export function StepDetail({ onBack, ...panel }: { onBack: () => void } & Pick<ComponentProps<typeof StepPanel>, "ticketId" | "found" | "writable" | "busy" | "onDecide">) {
  const { s, name } = useStepCopy();
  const { part, step, label } = panel.found;
  // A state chosen below keeps the focus on its button; everything else reads the step again.
  const [byHand, setByHand] = useState(false);
  const set = (state: StepState) => {
    if (panel.busy || state === step.state) return;
    setByHand(true);
    panel.onDecide({ kind: "set", state });
  };
  return <div className="grid min-w-0 gap-2.5" onKeyDown={event => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    onBack();
  }}>
    <Button type="button" size="sm" variant="ghost" className="-ms-2.5 justify-self-start" onClick={onBack}><ChevronLeft aria-hidden />{s.all}</Button>
    <StepPanel key={step.state} {...panel} focus={!byHand} onDecide={decision => { setByHand(false); panel.onDecide(decision); }} />
    {panel.writable ? <div role="group" aria-label={`${part.name}, ${name(label)}`} className="grid w-full grid-cols-3 gap-1.5 border-t border-border/60 pt-3 sm:flex sm:flex-wrap">
      {STEP_STATES.map(state => <Button key={state} type="button" variant="outline" aria-pressed={step.state === state} onClick={() => set(state)}
        className={cn("max-sm:gap-1 max-sm:px-1 max-sm:text-xs sm:px-2.5", step.state === state && "border-primary/70 bg-primary/20 hover:bg-primary/20")}><StepMark state={state} />{s.state[state]}</Button>)}
    </div> : <p className="text-control text-muted-foreground">{s.state[step.state]}</p>}
  </div>;
}
