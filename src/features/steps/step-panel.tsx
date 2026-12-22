import { useEffect, useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { Check, CornerUpLeft, PenLine, Send, X } from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import { StepMark } from "@/components/step-mark";
import { Button, IconButton } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useStepCopy } from "@/lib/step-copy";
import { cn } from "@/lib/utils";
import { STEP_LIMITS } from "../../../shared/ticket-steps";
import type { StepDecision } from "./adapters/steps";
import { StepLinks } from "./step-links";
import type { findStep } from "./step-map";

/**
 * One step on its own: what to know, what to look at, and the decision it waits for.
 * One tap decides. Sending back or a free answer opens a single line to type.
 */
export function StepPanel({ ticketId, found, writable, busy, focus, extra, onDecide }: {
  ticketId: Id<"tickets">;
  found: NonNullable<ReturnType<typeof findStep>>;
  writable: boolean;
  busy: boolean;
  /** Staff asked for this step, so its heading takes the focus. */
  focus: boolean;
  /** One more button beside the decision. */
  extra?: ReactNode;
  onDecide: (decision: StepDecision) => void;
}) {
  const { s, name } = useStepCopy();
  const { part, step, kind, label } = found;
  const heading = useRef<HTMLHeadingElement>(null);
  const [writing, setWriting] = useState(false);
  const [words, setWords] = useState("");
  const [takeFocus] = useState(focus);
  useEffect(() => { if (takeFocus) heading.current?.focus({ preventScroll: true }); }, [takeFocus]);
  const title = `${part.name}, ${name(label)}`;
  const stuck = step.state === "stuck";
  const waits = writable && (stuck || step.state === "check");
  // A question without ready answers starts with the line to type.
  const typing = waits && (writing || (stuck && !step.choices));
  const fixed = step.state === "check" && step.note !== undefined;
  const main = stuck ? step.question : step.say;
  const act = (decision: StepDecision) => (event: MouseEvent) => {
    // The second half of a double tap would decide the step that comes next.
    if (event.detail > 1 || busy) return;
    onDecide(decision);
  };
  const close = () => { setWriting(false); setWords(""); heading.current?.focus({ preventScroll: true }); };
  function send(event: FormEvent) {
    event.preventDefault();
    const text = words.trim();
    if (busy || (stuck && !text)) return;
    onDecide(stuck ? { kind: "answer", answer: text } : { kind: "back", note: text });
  }

  return <div className="grid min-w-0 gap-2.5">
    <div className="grid gap-1">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-control">
        <span className="inline-flex min-w-0 items-center gap-1.5 font-medium"><StepMark state={step.state} />{title}<span className="sr-only">: {s.state[step.state]}</span></span>
        {/* Where this step sits in its part. The words around it say the same. */}
        <span aria-hidden className="ms-auto flex gap-1">{kind.steps.map(({ key }) => {
          const other = part.steps.find(item => item.key === key);
          return other && <span key={key} data-state={other.state} className={cn("step-dot", key === step.key && "ring-2 ring-foreground ring-offset-2 ring-offset-background")} />;
        })}</span>
      </div>
      <h4 ref={heading} tabIndex={-1} className="text-lg font-semibold leading-snug outline-none [text-wrap:balance]">{main ?? (waits ? s.look : title)}</h4>
      {fixed && <p className="text-control text-muted-foreground">{step.note ? s.fixed(step.note) : s.fixedPlain}</p>}
      {!fixed && step.note && <p className="text-control text-muted-foreground">{s.youSaid(step.note)}</p>}
      {step.answer && <p className="text-control text-muted-foreground">{step.question && !stuck ? `${step.question} ` : ""}{s.youSaid(step.answer)}</p>}
    </div>
    {step.links ? <StepLinks key={`${part.key}.${step.key}`} ticketId={ticketId} cell={{ part: part.key, step: step.key }} /> : null}
    {typing ? <form className="flex gap-2" onSubmit={send} onKeyDown={event => {
      if (event.key !== "Escape" || !writing) return;
      event.preventDefault();
      event.stopPropagation();
      close();
    }}>
      <Input autoFocus={writing} value={words} onChange={event => setWords(event.target.value)} maxLength={stuck ? STEP_LIMITS.answer : STEP_LIMITS.note} autoComplete="off"
        aria-label={stuck ? s.yourAnswer : s.wrong} placeholder={stuck ? s.yourAnswer : s.wrong} className="min-w-0 flex-1" />
      <Button type="submit" busy={busy}>{stuck ? <Send aria-hidden /> : <CornerUpLeft aria-hidden />}{stuck ? s.send : s.back}</Button>
      {writing ? <IconButton label={s.cancel} variant="outline" onClick={close}><X aria-hidden /></IconButton> : extra}
    </form> : (waits || extra) && <div className="flex flex-wrap items-center gap-2">
      {waits && stuck && step.choices?.map(choice => <Button key={choice} type="button" variant="outline" className="max-w-full whitespace-normal border-primary/60 max-sm:flex-auto" onClick={act({ kind: "answer", answer: choice })}>{choice}</Button>)}
      {waits && stuck && <IconButton label={s.otherAnswer} variant="outline" onClick={() => setWriting(true)}><PenLine aria-hidden /></IconButton>}
      {waits && !stuck && <>
        <Button type="button" className="max-sm:flex-auto" onClick={act({ kind: "ok" })}><Check aria-hidden />{s.good}</Button>
        <Button type="button" variant="outline" className="max-sm:flex-auto" onClick={() => setWriting(true)}><CornerUpLeft aria-hidden />{s.back}</Button>
      </>}
      {extra}
    </div>}
  </div>;
}
