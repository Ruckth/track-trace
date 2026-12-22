import { StepBar } from "@/components/step-mark";
import { Chip } from "@/components/ui/chip";
import { useStepCopy } from "@/lib/step-copy";
import { cn } from "@/lib/utils";
import type { TicketSummary } from "../../shared/ticket-contracts";
import { NO_STEPS } from "../../shared/ticket-steps";

/** How far a big Ticket is and whether it waits for staff. Other Tickets show nothing. */
export function TicketStepFacts({ item }: { item: Pick<TicketSummary, "steps" | "status" | "lifecycle"> }) {
  const { s } = useStepCopy();
  const { steps } = item;
  if (!steps?.total) return null;
  const { done, total, needs, approved } = steps;
  const live = item.lifecycle === "active" && item.status !== "done";
  return <span data-slot="step-facts" className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 whitespace-nowrap">
    {live && (!approved ? <Chip tone="primary">{s.planWaiting}</Chip> : needs > 0 && <Chip tone="primary">{s.needYou(needs)}</Chip>)}
    {approved && <span className="inline-flex items-center gap-1.5 tabular-nums">
      <StepBar counts={{ ...NO_STEPS, done, todo: total - done }} className={cn("h-1.5 w-14", live && needs > 0 && "max-sm:hidden")} />
      <span aria-hidden>{done}/{total}</span><span className="sr-only">{s.of(done, total)}</span>
    </span>}
  </span>;
}
