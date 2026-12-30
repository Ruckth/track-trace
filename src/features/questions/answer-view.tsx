import { Check } from "lucide-react";
import { Component, lazy, useEffect, type ReactNode } from "react";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { useCustomerTickets } from "@/features/tickets/adapter";
import { nextAsk } from "@/features/tickets/customer-queue";
import type { Ticket } from "@/lib/types";
import type { AskAnswerProblem, AskQuestion } from "../../../shared/customer-asks";
import { errorCode } from "../../../shared/errors";
import { useAsk, useCustomerAskActions } from "./adapters/customer-asks";
import { answersById } from "./answer-logic";
import { PriceBody, PriceButtons } from "./answer-price";
import { QuestionFooter, QuestionProgress } from "./answer-questions";
import { ReadBody, WithdrawnBody } from "./answer-read";
import { Onward, Shell, StandingFooter } from "./answer-shell";
import { useColleagueCopy } from "./colleague-copy";
import { NeededBy } from "./needed-by-chip";
import { useQuestionCopy, type QuestionCopy } from "./question-copy";
import { QuestionView } from "./question-view";
import { useAnswer, type Ask } from "./use-answer";
import { useQuestionFlow } from "./use-question-flow";

const AnswerPage = lazy(() => import("@/features/pages/answer-page").then(module => ({ default: module.AnswerPage })));

type Props = {
  customerId: string; projectId: Id<"projects">; ticket: Ticket; askId: string;
  onBack: () => void;
  /** Leaves the questions for the messages of the same issue. */
  onConversation: () => void;
  onNext: (ticketId: Id<"tickets">, askId: string) => void;
};

/** Answering one ask: the detail pane on a desktop, the whole screen on a phone. */
export function AnswerView(props: Props) {
  return <AskBoundary key={props.askId} onBack={props.onBack}><AnswerLoader {...props} /></AskBoundary>;
}

/** A query for an ask the customer may not read throws; say so and let them go back. */
class AskBoundary extends Component<{ children: ReactNode; onBack: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError(error: unknown) {
    if (errorCode(error) !== "ASK_UNAVAILABLE") throw error;
    return { failed: true };
  }
  render() { return this.state.failed ? <Unavailable onBack={this.props.onBack} /> : this.props.children; }
}

function Unavailable({ onBack }: { onBack: () => void }) {
  const copy = useQuestionCopy();
  return <Shell title={copy.questions} onBack={onBack} footer={<Button type="button" className="ml-auto" onClick={onBack}>{copy.done}</Button>}>
    <Notice tone="info">{copy.unavailable}</Notice>
  </Shell>;
}

function AnswerLoader(props: Props) {
  const ask = useAsk(props.askId);
  const { markSeen } = useCustomerAskActions();
  const copy = useQuestionCopy();
  const seen = ask && ask.ticketId === props.ticket._id && ask.state !== "withdrawn" ? ask.id : undefined;
  useEffect(() => {
    // Staff see "Seen"; a lost mark is repeated on the next opening.
    if (seen) void markSeen({ id: seen }).catch(() => {});
  }, [seen, markSeen]);
  if (ask === undefined) return <Shell title={copy.questions} onBack={props.onBack}><Loading rows={3} /></Shell>;
  if (ask.ticketId !== props.ticket._id) return <Unavailable onBack={props.onBack} />;
  return <AnswerForm key={ask.id} {...props} ask={ask} />;
}

function problemText(problem: AskAnswerProblem, question: AskQuestion, copy: QuestionCopy) {
  if (problem === "other_text") return copy.writeOther;
  if (problem === "too_long") return copy.tooLong;
  return question.answer === "text" ? copy.writeAnswer : question.answer === "many" ? copy.pickSome : copy.pickOne;
}

/**
 * Picks the screen the ask is on. Each one fills the same Shell in the same place, so the page beside the questions
 * is not loaded again when the screen changes.
 */
function AnswerForm({ customerId, projectId, ticket, askId, ask, onBack, onConversation, onNext }: Props & { ask: Ask }) {
  const copy = useQuestionCopy(), colleagues = useColleagueCopy();
  const waiting = useCustomerTickets(projectId, "waiting");
  const answer = useAnswer(customerId, askId, ask);
  const flow = useQuestionFlow(answer, ask);
  const { questions, answers, form } = answer;
  const { question } = flow;
  // A yes/no ask is titled by its question, which is already on screen: name the issue instead.
  // Without its own title a set is named after its first question, which stands right below.
  const title = questions[0]?.prompt.startsWith(ask.title) ? ticket.title : ask.title;
  // A LINE group answers without a name.
  const by = ask.by ?? ask.lineName;

  const shown = form ? answers : answersById(ask.answers);
  const pane = ask.pageId && <AnswerPage ticketId={ticket._id} pageId={ask.pageId} questions={questions} answers={Object.values(shown).filter(item => item !== undefined)} look={form ? question?.id : undefined} />;
  const onward = <Onward next={nextAsk(waiting.results, ask.id)} onNext={onNext} onBack={onBack} />;
  const standing = <StandingFooter failure={answer.failure} onward={onward}
    onChange={ask.state === "answered" && !ask.locked && !ask.ownOnly ? () => answer.startChange(answersById(ask.answers)) : undefined} />;

  if (ask.state === "withdrawn") {
    return <Shell title={ticket.title} onBack={onBack} onConversation={onConversation} footer={onward}>
      <WithdrawnBody answer={answer} />
    </Shell>;
  }
  if (ask.price) {
    return <Shell title={ticket.title} onBack={onBack} onConversation={onConversation} footer={form ? <PriceButtons answer={answer} /> : standing}>
      <PriceBody ask={ask} price={ask.price} answer={answer} by={by} />
    </Shell>;
  }
  if (!form) {
    return <Shell title={title} pane={pane} onBack={onBack} onConversation={onConversation} footer={standing}>
      <ReadBody ask={ask} answer={answer} by={by} />
    </Shell>;
  }
  if (!question) return <Shell title={title} onBack={onBack}><Loading /></Shell>;

  return <Shell title={title} pane={pane} onBack={onBack} onConversation={onConversation} bodyRef={flow.bodyRef}
    sub={<>
      {ask.neededBy !== undefined && ask.state === "open" && <NeededBy at={ask.neededBy} />}
      {answer.saved && <span role="status" className="inline-flex items-center gap-0.5"><Check aria-hidden className="size-3" />{copy.saved}</span>}
    </>}
    progress={questions.length > 1 && <QuestionProgress answer={answer} flow={flow} />}
    footer={<QuestionFooter answer={answer} flow={flow} />}>
    {ask.priceBy !== undefined && <p className="text-xs text-muted-foreground">{colleagues.price(ask.priceBy)}</p>}
    <QuestionView key={question.id} question={question} answer={answers[question.id]} onChange={flow.change} onPick={flow.picked}
      noteOpen={flow.noteFor === question.id} headingRef={answer.headingRef}
      error={flow.error?.id === question.id ? problemText(flow.error.problem, question, copy) : undefined} />
  </Shell>;
}
