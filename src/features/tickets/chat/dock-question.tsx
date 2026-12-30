import { CircleCheck, ListChecks, MessageCircle, MessageCircleQuestion, RotateCcw, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { usePageCopy } from "@/features/pages/page-copy";
import { answerState } from "@/features/questions/answers-given";
import { useAnswersGiven, useQuickAnswers } from "@/features/questions/fix-check";
import { GivenAnswer } from "@/features/questions/given-answer";
import { NeededBy } from "@/features/questions/needed-by-chip";
import { fill, useQuestionCopy } from "@/features/questions/question-copy";
import { YesNoButtons } from "@/features/questions/yes-no-buttons";
import type { Ticket } from "@/lib/types";
import { cn } from "@/lib/utils";
import { myAsksInOrder, openAsksInOrder } from "../customer-queue";
import { inOneLanguage } from "../../../../shared/price-ask";

/** One line above the reply box: what is asked, and the buttons that answer it. */
function Row({ icon: Icon, tone = "text-primary", title, label, onOpen, meta, children }: {
  icon: typeof CircleCheck; tone?: string; title: string; label?: string; onOpen?: () => void; meta?: ReactNode; children?: ReactNode;
}) {
  const text = <><Icon aria-hidden className={cn("mt-0.5 size-4 shrink-0", tone)} /><span className="line-clamp-2 min-w-0 text-start text-sm font-semibold leading-5 [overflow-wrap:anywhere]">{title}</span></>;
  return <div role="group" aria-label={title} className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
    <div className="flex min-w-0 flex-1 basis-36 flex-col">
      {onOpen ? <button type="button" aria-label={label} onClick={onOpen} className="touch-area relative flex min-h-6 min-w-0 items-start gap-2 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{text}</button>
        : <p className="flex min-w-0 items-start gap-2">{text}</p>}
      {meta && <div className="flex flex-wrap items-center gap-x-2 ps-6 text-xs text-muted-foreground">{meta}</div>}
    </div>
    {children && <div className="ms-auto flex shrink-0 items-center gap-1.5">{children}</div>}
  </div>;
}

/**
 * What the team waits for, one thing at a time, right above the reply box: the first open question, a written one,
 * or "Is it fixed?". The answer just given stays until the chat is left, so it can still be changed.
 */
export function DockQuestion({ ticket, written, typing, hasWords, onWrite, onOpenAsk, onSeeChange }: {
  ticket: Ticket;
  /** A question in words that nothing is written for yet, and that other messages follow. The newest message needs no second line. */
  written?: string; onWrite: () => void;
  /** The keyboard of a phone is open, so there is little room. */
  typing: boolean; hasWords: boolean;
  onOpenAsk?: (askId: string) => void;
  /** The page that shows what the team changed. */
  onSeeChange?: () => void;
}) {
  const copy = useQuestionCopy(), pageCopy = usePageCopy(), { language } = useI18n();
  const quick = useQuickAnswers();
  const given = useAnswersGiven().filter(answer => answer.ticketId === ticket._id && answerState(answer, ticket) !== "over");
  const answered = given.filter(answer => answer.ask).at(-1), check = given.find(answer => !answer.ask);
  // One that waits for a colleague can be looked at here, after what this reader has to answer.
  const ask = onOpenAsk && (myAsksInOrder(ticket.openAsks).at(0) ?? openAsksInOrder(ticket.openAsks).at(0)), theirs = ask && ask.theirs;
  const done = ticket.status === "done", checking = done && ticket.customerCheck === "asked";
  const seeChange = done && onSeeChange && <Button type="button" variant="outline" onClick={onSeeChange}><Sparkles aria-hidden className="text-primary" />{pageCopy.seeChange}</Button>;
  if (!ask && !answered && !check && !written && !done) return null;
  return <section aria-label={copy.questions} data-slot="dock-question" className="space-y-1.5 pt-2">
    {answered && !(typing && (ask || written)) && <Row icon={MessageCircleQuestion} title={inOneLanguage(answered.ask!.title, language)} onOpen={onOpenAsk && (() => onOpenAsk(answered.ask!.id))}>
      <GivenAnswer key={answered.key} answer={answered} locked={answerState(answered, ticket) === "locked"} busy={quick.busy(answered.key)} onAnswer={yes => quick.yesNo(ticket, answered.ask!, yes, answered.row)} />
    </Row>}
    {ask ? <Row key={ask.id} icon={ask.kind === "yesno" ? MessageCircleQuestion : ListChecks} title={inOneLanguage(ask.title, language)}
      label={theirs === undefined ? fill(copy.answerNamed, { x: inOneLanguage(ask.title, language) }) : `${copy.view}: ${inOneLanguage(ask.title, language)}`} onOpen={() => onOpenAsk(ask.id)}
      meta={!typing && (theirs !== undefined || ask.kind === "questions" || ask.neededBy !== undefined || ask.remindedAt !== undefined) && <>
        {theirs !== undefined ? <span>{theirs ? fill(copy.waitsFor, { n: theirs }) : copy.waiting}</span> : ask.kind === "questions" && <span>{ask.questionCount === 1 ? copy.oneQuestion : fill(copy.manyQuestions, { n: ask.questionCount })}</span>}
        {ask.neededBy !== undefined && <NeededBy at={ask.neededBy} />}
        {ask.remindedAt !== undefined && <span className="font-medium text-foreground">{copy.reminder}</span>}
      </>}>
      {/* Words under such a question are an ordinary message: it stays open, and its buttons come back. */}
      {theirs !== undefined ? <Button type="button" variant="outline" onClick={() => onOpenAsk(ask.id)}>{copy.view}</Button>
        : ask.kind === "questions" ? <Button type="button" onClick={() => onOpenAsk(ask.id)}>{copy.open}</Button>
        : !(typing && hasWords) && <YesNoButtons busy={quick.busy(ask.id)} onAnswer={yes => void quick.yesNo(ticket, ask, yes)} />}
    </Row>
      : written ? <Row icon={MessageCircle} title={written} onOpen={onWrite} />
      : checking ? <Row icon={CircleCheck} tone="text-tone-emerald" title={copy.isItFixed}>
        {seeChange}<YesNoButtons fixed busy={quick.busy(ticket._id)} onAnswer={yes => void quick.fixed(ticket, yes)} />
      </Row> : null}
    {check ? <div role="group" aria-label={copy.isItFixed} className="flex flex-wrap items-center justify-end gap-1.5">
      <GivenAnswer answer={check} locked={answerState(check, ticket) === "locked"} busy={quick.busy(ticket._id)} onAnswer={yes => quick.fixed(ticket, yes, check.row)} />
      {seeChange}
    </div> : done && !checking && <div className="flex flex-wrap items-center gap-1.5">
      <Button type="button" variant="outline" busy={quick.busy(ticket._id)} onClick={() => void quick.fixed(ticket, false)}><RotateCcw aria-hidden />{copy.happenedAgain}</Button>
      {seeChange}
    </div>}
  </section>;
}
