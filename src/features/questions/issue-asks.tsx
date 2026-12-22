import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Ticket } from "@/lib/types";
import { openAsksInOrder } from "@/features/tickets/customer-queue";
import { useQuickAnswers } from "./fix-check";
import { fill, useQuestionCopy } from "./question-copy";
import { NeededBy } from "./needed-by-chip";
import { TurnCard, YesNoButtons } from "./your-turn-card";

/** At the top of an issue: what it needs from the customer now. */
export function IssueAsks({ ticket, onOpenAsk }: { ticket: Ticket; onOpenAsk: (askId: string) => void }) {
  const copy = useQuestionCopy();
  const quick = useQuickAnswers();
  const asks = openAsksInOrder(ticket.openAsks);
  const checking = ticket.status === "done" && ticket.customerCheck === "asked";
  if (!asks.length && ticket.status !== "done") return null;
  return <section aria-label={copy.questions} className="space-y-2">
    {asks.map(ask => <TurnCard key={ask.id} ticketId={ticket._id} kind={ask.kind} example={ask.example}
      title={ask.title} label={fill(copy.answerNamed, { x: ask.title })} onOpen={() => onOpenAsk(ask.id)}
      meta={<>
        {ask.kind === "questions" && <span>{ask.questionCount === 1 ? copy.oneQuestion : fill(copy.manyQuestions, { n: ask.questionCount })}</span>}
        {ask.neededBy !== undefined && <NeededBy at={ask.neededBy} />}
        {ask.remindedAt !== undefined && <span className="font-medium text-foreground">{copy.reminder}</span>}
      </>}
      buttons={ask.kind === "yesno" && <YesNoButtons busy={quick.busy(ask.id)} onAnswer={yes => void quick.yesNo(ask.id, yes)} />} />)}
    {checking && <div role="group" aria-label={copy.isItFixed} className="rounded-xl border border-tone-emerald/30 bg-tone-emerald/10 p-2">
      <p className="pb-1.5 text-sm font-semibold text-tone-emerald">{copy.isItFixed}</p>
      <div className="grid grid-cols-2 gap-2"><YesNoButtons fixed busy={quick.busy(ticket._id)} onAnswer={yes => void quick.fixed(ticket, yes)} /></div>
    </div>}
    {ticket.status === "done" && !checking && <Button type="button" variant="outline" busy={quick.busy(ticket._id)}
      onClick={() => void quick.fixed(ticket, false)}><RotateCcw aria-hidden />{copy.happenedAgain}</Button>}
  </section>;
}
