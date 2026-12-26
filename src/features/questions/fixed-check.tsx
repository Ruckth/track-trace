import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Ticket } from "@/lib/types";
import { answerState } from "./answers-given";
import { useAnswersGiven, useQuickAnswers } from "./fix-check";
import { GivenAnswer } from "./given-answer";
import { useQuestionCopy } from "./question-copy";
import { YesNoButtons } from "./yes-no-buttons";

/** Under a page that shows the result: "Is it fixed?" on an issue that is done, the answer once it is given, and later a way to say that it came back. */
export function FixedCheck({ ticket }: { ticket: Ticket }) {
  const copy = useQuestionCopy();
  const quick = useQuickAnswers();
  const check = useAnswersGiven().find(answer => answer.ticketId === ticket._id && !answer.ask && answerState(answer, ticket) !== "over");
  const checking = ticket.status === "done" && ticket.customerCheck === "asked";
  return <>
    {checking && <div role="group" aria-label={copy.isItFixed} className="flex flex-wrap items-center gap-1.5 border-y py-1.5">
      <p className="me-auto text-sm font-semibold text-tone-emerald">{copy.isItFixed}</p>
      <YesNoButtons fixed busy={quick.busy(ticket._id)} onAnswer={yes => void quick.fixed(ticket, yes)} />
    </div>}
    {check ? <div role="group" aria-label={copy.isItFixed} className="flex flex-wrap items-center gap-1.5">
      <GivenAnswer answer={check} locked={answerState(check, ticket) === "locked"} busy={quick.busy(ticket._id)} onAnswer={yes => quick.fixed(ticket, yes, check.row)} />
    </div> : ticket.status === "done" && !checking && <div className="flex flex-wrap items-center gap-1.5">
      <Button type="button" size="sm" variant="text" className="-ms-1.5" busy={quick.busy(ticket._id)}
        onClick={() => void quick.fixed(ticket, false)}><RotateCcw aria-hidden />{copy.happenedAgain}</Button>
    </div>}
  </>;
}
