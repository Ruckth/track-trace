import { useEffect, useRef, useState, type FormEvent } from "react";
import { Plus } from "lucide-react";
import { StepMark } from "@/components/step-mark";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { useStepCopy } from "@/lib/step-copy";
import { STARTER_KINDS, STEP_LIMITS } from "../../../shared/ticket-steps";
import type { StepPart, StepPlan } from "./adapters/steps";
import { StepMap, type CellId } from "./step-map";

/**
 * Reads a new plan, or shapes one by hand: tap a square to skip it, remove a part, add a part.
 * Nothing starts until staff approve the plan they see.
 */
export function StepEditor({ plan, reference, first, busy, onSkip, onRemove, onAdd, onFinish }: {
  plan: StepPlan | null;
  reference: string;
  /** The plan still waits for approval. */
  first: boolean;
  busy: boolean;
  onSkip: (cell: CellId, skip: boolean) => void;
  onRemove: (part: StepPart) => void;
  /** Resolves true once the part is saved. */
  onAdd: (name: string, kind: string) => Promise<boolean>;
  onFinish: () => void;
}) {
  const { s, name } = useStepCopy();
  const [part, setPart] = useState("");
  const kinds = [...(plan?.kinds ?? []), ...STARTER_KINDS.filter(item => !plan?.kinds.some(used => used.key === item.key))];
  const [chosen, setChosen] = useState("");
  const kind = kinds.some(item => item.key === chosen) ? chosen : kinds[0].key;
  const input = useRef<HTMLInputElement>(null);
  const empty = !plan?.parts.length;
  // Adding the first part is the only thing to do here, so typing starts at once.
  const [startEmpty] = useState(empty);
  useEffect(() => { if (startEmpty) input.current?.focus({ preventScroll: true }); }, [startEmpty]);

  async function add(event: FormEvent) {
    event.preventDefault();
    const words = part.trim();
    if (!words) { input.current?.focus(); return; }
    if (!busy && await onAdd(words, kind)) {
      setPart("");
      input.current?.focus({ preventScroll: true });
    }
  }

  return <div className="grid min-w-0 gap-3">
    {empty ? <div>
      <p className="text-sm font-medium">{s.hello}</p>
      <p className="text-xs text-muted-foreground">{s.tell(reference)}</p>
    </div> : <>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h4 className="text-base font-semibold leading-snug">{first ? s.planSay : s.edit}</h4>
        <p className="text-xs tabular-nums text-muted-foreground">{s.planSize(plan.parts.length, plan.total)}</p>
      </div>
      <p className="-mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1"><StepMark state="todo" />{s.needed}</span>
        <span className="inline-flex items-center gap-1"><StepMark state="skip" />{s.skipped}</span>
        <span>{s.tap}</span>
      </p>
      <StepMap plan={plan} mode="edit" onSkip={onSkip} onRemove={onRemove} />
    </>}
    <form className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:grid-cols-[minmax(0,1fr)_9rem_auto]" onSubmit={event => { void add(event); }}>
      <Input ref={input} value={part} onChange={event => setPart(event.target.value)} maxLength={STEP_LIMITS.name} aria-label={s.part} placeholder={s.part} className="max-sm:col-span-2" autoComplete="off" />
      <Select value={kind} onChange={event => setChosen(event.target.value)} aria-label={s.kind}>
        {kinds.map(item => <option key={item.key} value={item.key}>{name(item.name)}</option>)}
      </Select>
      <Button type="submit" variant="outline"><Plus aria-hidden />{s.add}</Button>
    </form>
    {!empty && <Button type="button" busy={busy} aria-disabled={!plan.total || busy || undefined} className="justify-self-end max-sm:justify-self-stretch"
      onClick={() => { if (plan.total) onFinish(); }}>{first ? s.approve : s.endEdit}</Button>}
  </div>;
}
