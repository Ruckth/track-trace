import { useRef, useState, type FormEvent, type MouseEvent, type ReactNode } from "react";
import { Check, Clock, CornerUpLeft, MessageCircleQuestion, PenLine, Send, X } from "lucide-react";
import type { Id } from "@convex/_generated/dataModel";
import { StepMark } from "@/components/step-mark";
import { Button, IconButton } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useStepCopy } from "@/lib/step-copy";
import { cn } from "@/lib/utils";
import { answerWords as questionWords, useQuestionCopy } from "@/features/questions/question-copy";
import { localizeAnswerSummary } from "../../../shared/customer-asks";
import { STEP_LIMITS } from "../../../shared/ticket-steps";
import { shownState, type StepDecision } from "./adapters/steps";
import { StepLinks } from "./step-links";
import type { findStep } from "./step-map";

/**
 * One step on its own: what to know, what to look at, and the decision it waits for.
 * One tap decides. Sending back or a free answer opens a single line to type.
 */
export function StepPanel({ ticketId, found, writable, askable, busy, extra, onDecide }: {
  ticketId: Id<"tickets">;
  found: NonNullable<ReturnType<typeof findStep>>;
  writable: boolean;
  /** The Ticket has a customer who can be asked. */
  askable: boolean;
  busy: boolean;
  /** One more button beside the decision. */
  extra?: ReactNode;
  onDecide: (decision: StepDecision) => void;
}) {
  const { s, name } = useStepCopy();
  const answerWords = questionWords(useQuestionCopy());
  const { part, step, kind, label } = found;
  const heading = useRef<HTMLHeadingElement>(null);
  const [writing, setWriting] = useState(false);
  const [words, setWords] = useState("");
  const title = `${part.name}, ${name(label)}`;
  const stuck = step.state === "stuck";
  const waits = writable && (stuck || step.state === "check");
  const ask = stuck ? step.ask : undefined;
  const reply = ask?.state === "answered" ? ask : undefined;
  const usable = reply?.unsure === false ? reply : undefined;
  const canAsk = waits && stuck && askable && !ask;
  // A question without ready answers starts with the line to type, unless the customer gave one. Words being typed stay.
  const typing = waits && (writing || (stuck && !step.choices && (!usable || words !== "")));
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

  const askButton = <Button type="button" variant="ghost" className="text-primary" onClick={act({ kind: "ask" })}><MessageCircleQuestion aria-hidden />{s.askCustomer}</Button>;

  const useButton = usable && <Button type="button" className="max-sm:flex-auto" onClick={act({ kind: "customer", at: usable.at })}><Check aria-hidden />{s.useAnswer}</Button>;
  const beside = canAsk || usable !== undefined;

  return <div className="grid min-w-0 gap-2.5">
    <div className="grid gap-1">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-control">
        <span className="inline-flex min-w-0 items-center gap-1.5 font-medium"><StepMark state={shownState(step)} />{title}<span className="sr-only">: {s.state[shownState(step)]}</span></span>
        {/* Where this step sits in its part. The words around it say the same. */}
        <span aria-hidden className="ms-auto flex gap-1">{kind.steps.map(({ key }) => {
          const other = part.steps.find(item => item.key === key);
          return other && <span key={key} data-state={shownState(other)} className={cn("step-dot", key === step.key && "ring-2 ring-foreground ring-offset-2 ring-offset-background")} />;
        })}</span>
      </div>
      <h4 ref={heading} data-step-heading tabIndex={-1} className="text-lg font-semibold leading-snug outline-none [text-wrap:balance]">{main ?? (waits ? s.look : title)}</h4>
      {fixed && <p className="text-control text-muted-foreground">{step.note ? s.fixed(step.note) : s.fixedPlain}</p>}
      {!fixed && step.note && <p className="text-control text-muted-foreground">{s.youSaid(step.note)}</p>}
      {step.answer && <p className="text-control text-muted-foreground">{step.question && !stuck ? `${step.question} ` : ""}{step.answerFrom ? s.customerSaid(localizeAnswerSummary(step.answer, answerWords)) : s.youSaid(step.answer)}</p>}
      {ask?.state === "open" && <p className="flex items-center gap-1.5 text-control text-tone-sky"><Clock aria-hidden className="size-4 shrink-0" />{s.waitsForCustomer} · {ask.seen ? s.seen : s.notSeen}</p>}
      {reply && <p className="border-s-2 border-tone-emerald ps-2.5 text-base font-medium whitespace-pre-wrap [overflow-wrap:anywhere]">{s.customerSaid(localizeAnswerSummary(reply.said, answerWords))}</p>}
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
      {writing ? <IconButton label={s.cancel} variant="outline" onClick={close}><X aria-hidden /></IconButton> : !beside && extra}
    </form> : (waits || extra) && <div className="flex flex-wrap items-center gap-2">
      {waits && useButton}
      {waits && stuck && !usable && step.choices?.map(choice => <Button key={choice} type="button" variant="outline" className="max-w-full whitespace-normal border-primary/60 max-sm:flex-auto" onClick={act({ kind: "answer", answer: choice })}>{choice}</Button>)}
      {waits && stuck && <IconButton label={s.otherAnswer} variant="outline" onClick={() => setWriting(true)}><PenLine aria-hidden /></IconButton>}
      {waits && !stuck && <>
        <Button type="button" className="max-sm:flex-auto" onClick={act({ kind: "ok" })}><Check aria-hidden />{s.good}</Button>
        <Button type="button" variant="outline" className="max-sm:flex-auto" onClick={() => setWriting(true)}><CornerUpLeft aria-hidden />{s.back}</Button>
      </>}
      {canAsk && askButton}
      {extra}
    </div>}
    {typing && !writing && beside && <div className="flex flex-wrap items-center gap-2">{useButton}{canAsk && askButton}{extra}</div>}
  </div>;
}
