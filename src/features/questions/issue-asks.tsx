import type { ReactNode } from "react";
import { RotateCcw, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Ticket } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ClosingLines } from "@/features/tickets/closing-lines-lazy";
import { openAsksInOrder } from "@/features/tickets/customer-queue";
import { usePageCopy } from "@/features/pages/page-copy";
import { answerState } from "./answers-given";
import { useAnswersGiven, useQuickAnswers } from "./fix-check";
import { GivenAnswer } from "./given-answer";
import { fill, useQuestionCopy } from "./question-copy";
import { NeededBy } from "./needed-by-chip";
import { TurnRow, YesNoButtons } from "./turn-row";

/** At the top of an issue: what it needs from the customer now. */
export function IssueAsks({ ticket, onOpenAsk, onSeeChange }: { ticket: Ticket; onOpenAsk: (askId: string) => void; /** The page that shows what the team changed. */ onSeeChange?: () => void }) {
  const copy = useQuestionCopy(), pageCopy = usePageCopy();
  const quick = useQuickAnswers();
  const asks = openAsksInOrder(ticket.openAsks);
  const given = useAnswersGiven().filter(answer => answer.ticketId === ticket._id && answerState(answer, ticket) !== "over");
  const answered = given.filter(answer => answer.ask);
  if (!asks.length && !given.length && ticket.status !== "done") return null;
  return <section aria-label={copy.questions} className={cn(asks.length + answered.length > 0 && "divide-y border-y")}>
    {answered.map(answer => {
      const ask = answer.ask!;
      return <TurnRow key={ask.id} ticketId={ticket._id} kind="yesno" example={ask.example} title={ask.title} label={ask.title} meta={null} onOpen={() => onOpenAsk(ask.id)}
        buttons={<GivenAnswer answer={answer} locked={answerState(answer, ticket) === "locked"} busy={quick.busy(ask.id)} onAnswer={yes => quick.yesNo(ticket, ask, yes, answer.row)} />} />;
    })}
    {asks.map(ask => <TurnRow key={ask.id} ticketId={ticket._id} kind={ask.kind} example={ask.example} questionCount={ask.questionCount}
      title={ask.title} label={fill(copy.answerNamed, { x: ask.title })} onOpen={() => onOpenAsk(ask.id)}
      meta={<>
        {ask.neededBy !== undefined && <NeededBy at={ask.neededBy} />}
        {ask.remindedAt !== undefined && <span className="font-medium text-foreground">{copy.reminder}</span>}
      </>}
      buttons={ask.kind === "yesno" && <YesNoButtons busy={quick.busy(ask.id)} onAnswer={yes => void quick.yesNo(ticket, ask, yes)} />} />)}
    {ticket.status === "done" && <div className="py-1.5"><ClosingLines fallback={null} ticketId={ticket._id} /></div>}
    <FixedCheck ticket={ticket}>
      {onSeeChange && <Button type="button" variant="outline" onClick={onSeeChange}><Sparkles aria-hidden className="text-primary" />{pageCopy.seeChange}</Button>}
    </FixedCheck>
  </section>;
}

/** "Is it fixed?" on an issue that is done, the answer once it is given, and later a way to say that it came back. */
export function FixedCheck({ ticket, children }: { ticket: Ticket; children?: ReactNode }) {
  const copy = useQuestionCopy();
  const quick = useQuickAnswers();
  const check = useAnswersGiven().find(answer => answer.ticketId === ticket._id && !answer.ask && answerState(answer, ticket) !== "over");
  const checking = ticket.status === "done" && ticket.customerCheck === "asked";
  return <>
    {checking && <div role="group" aria-label={copy.isItFixed} className="flex flex-wrap items-center gap-1.5 border-y py-1.5">
      <p className="me-auto text-sm font-semibold text-tone-emerald">{copy.isItFixed}</p>
      {children}
      <YesNoButtons fixed busy={quick.busy(ticket._id)} onAnswer={yes => void quick.fixed(ticket, yes)} />
    </div>}
    {check ? <div role="group" aria-label={copy.isItFixed} className="flex flex-wrap items-center gap-1.5">
      <GivenAnswer answer={check} locked={answerState(check, ticket) === "locked"} busy={quick.busy(ticket._id)} onAnswer={yes => quick.fixed(ticket, yes, check.row)} />
    </div> : ticket.status === "done" && !checking && <div className="flex flex-wrap items-center gap-1.5">
      <Button type="button" size="sm" variant="text" className="-ms-1.5" busy={quick.busy(ticket._id)}
        onClick={() => void quick.fixed(ticket, false)}><RotateCcw aria-hidden />{copy.happenedAgain}</Button>
      {children}
    </div>}
  </>;
}
