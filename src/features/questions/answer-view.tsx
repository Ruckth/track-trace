import { ArrowLeft, ArrowRight, Check, MessageCircle, NotebookPen, Star, Undo2 } from "lucide-react";
import { Component, lazy, Suspense, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { Button, IconButton } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { Textarea } from "@/components/ui/textarea";
import { priceCopy } from "@/features/quotes/price-copy";
import { PriceFacts } from "@/features/quotes/price-facts";
import { useCustomerTickets } from "@/features/tickets/adapter";
import { nextAsk } from "@/features/tickets/customer-queue";
import { localizeError, useCopy, useI18n } from "@/lib/i18n";
import type { Ticket } from "@/lib/types";
import { cn } from "@/lib/utils";
import { PAGE_START, PAGE_START_YES } from "../../../shared/page-questions";
import { answerText, ASK_LIMITS, optionLabel, type AskAnswer, type AskAnswerProblem, type AskQuestion } from "../../../shared/customer-asks";
import { errorCode } from "../../../shared/errors";
import { useAsk, useCustomerAskActions } from "./adapters/customer-asks";
import { clearAnswerDraft, loadAnswerDraft, saveAnswerDraft, type AnswerDraft } from "./answer-drafts";
import {
  answersById, collectAnswers, fillRecommended, firstProblem, hasAnswer, ownWords, recommendable, sameAnswers, shouldAdvance, type Answers,
} from "./answer-logic";
import { forgetAnswer } from "./answers-given";
import { useColleagueCopy } from "./colleague-copy";
import { YesNoButtons } from "./yes-no-buttons";
import { NeededBy } from "./needed-by-chip";
import { answerWords, fill, useQuestionCopy, type QuestionCopy } from "./question-copy";
import { Example, ExamplePreview, previewText, QuestionView } from "./question-view";
import { inOneLanguage } from "../../../shared/price-ask";

const AnswerPage = lazy(() => import("@/features/pages/answer-page").then(module => ({ default: module.AnswerPage })));

const ADVANCE_PAUSE = 350;
/** High-contrast modes drop backgrounds, and these bars are nothing else. */
const forcedBar = "forced-colors:[forced-color-adjust:none]";

type Props = {
  customerId: string; projectId: Id<"projects">; ticket: Ticket; askId: string;
  onBack: () => void;
  /** Leaves the questions for the messages of the same issue. */
  onConversation: () => void;
  onNext: (ticketId: Id<"tickets">, askId: string) => void;
};
type Ask = NonNullable<ReturnType<typeof useAsk>>;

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

/**
 * One line of controls, a scrolling body that starts with what this is about, and a bottom bar that stays in reach:
 * at the bottom of a phone, right under the answers on a computer. Short questions keep it in one place.
 */
function Shell({ title, sub, onBack, onConversation, progress, footer, bodyRef, pane, children }: {
  title: string; sub?: ReactNode; onBack: () => void; progress?: ReactNode; footer?: ReactNode;
  /** The messages behind the questions. */
  onConversation?: () => void;
  /** The page the questions belong to. */
  pane?: ReactNode;
  bodyRef?: React.Ref<HTMLDivElement>; children: ReactNode;
}) {
  const copy = useQuestionCopy();
  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.key !== "Escape" || event.defaultPrevented || (event.target as Element).closest("[role=dialog], [role=alertdialog]")) return;
    // An example that just opened does not have the focus yet. Escape is for it, not for the questions behind it.
    if (document.querySelector("[role=dialog][data-open], [role=alertdialog][data-open]")) return;
    event.stopPropagation();
    onBack();
  }
  return <section id="customer-ticket-detail" data-answer-view tabIndex={-1} onKeyDown={onKeyDown} aria-label={title}
    className={cn("flex min-w-0 flex-col bg-background outline-none [overflow-wrap:anywhere] max-lg:fixed max-lg:inset-0 max-lg:z-40",
      pane ? "lg:fixed lg:inset-0 lg:z-40 lg:grid lg:grid-cols-[minmax(0,1fr)_26rem] lg:grid-rows-[auto_minmax(0,1fr)_auto]" : "lg:h-full")}>
    <header className="col-start-2 flex shrink-0 items-start gap-1 px-1 pt-[max(.25rem,env(safe-area-inset-top))] sm:px-2">
      <IconButton label={copy.back} onClick={onBack}><ArrowLeft aria-hidden /></IconButton>
      <div className="min-w-0 flex-1">{progress}</div>
      {onConversation && <IconButton data-conversation label={copy.conversation} onClick={onConversation}><MessageCircle aria-hidden /></IconButton>}
    </header>
    {pane && <Suspense fallback={null}>{pane}</Suspense>}
    <div ref={bodyRef} className={cn("col-start-2 min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain px-3 pb-3 pt-1 sm:px-4 sm:pb-4 lg:ps-6", !pane && "lg:min-h-80 lg:flex-initial")}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        <h2 data-answer-title tabIndex={-1} className="line-clamp-1 min-w-0 font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">{title}</h2>
        {sub}
      </div>
      {children}
    </div>
    {footer && <footer className="col-start-2 flex shrink-0 flex-wrap items-center gap-1.5 border-t px-2 pt-2 pb-[max(.5rem,env(safe-area-inset-bottom))] sm:px-3">{footer}</footer>}
  </section>;
}

function problemText(problem: AskAnswerProblem, question: AskQuestion, copy: QuestionCopy) {
  if (problem === "other_text") return copy.writeOther;
  if (problem === "too_long") return copy.tooLong;
  return question.answer === "text" ? copy.writeAnswer : question.answer === "many" ? copy.pickSome : copy.pickOne;
}

/** Once on screen, so a screen reader starts at the top of the new view. */
function focusOnMount(node: HTMLElement | null) { node?.focus({ preventScroll: true }); }

/** When the answer that stands was given or last changed. */
const lastGiven = ({ answeredAt, changedAt }: { answeredAt?: number; changedAt?: number }) => changedAt ?? answeredAt ?? null;

function AnswerForm({ customerId, projectId, ticket, askId, ask, onBack, onConversation, onNext }: Props & { ask: Ask }) {
  const { t, language } = useI18n();
  const copy = useQuestionCopy(), colleagues = useColleagueCopy(), priceWords = useCopy(priceCopy);
  const actions = useCustomerAskActions();
  const waiting = useCustomerTickets(projectId, "waiting");
  const questions = ask.questions ?? [];
  const [stored] = useState(() => loadAnswerDraft(customerId, askId));
  const [editing, setEditing] = useState(() => stored?.editing === true);
  const [answers, setAnswers] = useState<Answers>(() => stored?.answers ?? answersById(ask.answers));
  const [at, setAt] = useState(() => stored?.index ?? 0);
  const [saved, setSaved] = useState(stored !== undefined);
  // Of whose answer this form knows. Another one since is a colleague's, and stays until it was read.
  const given = lastGiven(ask);
  const [replaces, setReplaces] = useState(() => stored?.replaces !== undefined ? stored.replaces : stored && !stored.editing ? null : given);
  const [unsent, setUnsent] = useState(stored !== undefined);
  const [noteFor, setNoteFor] = useState<string>();
  const [error, setError] = useState<{ id: string; problem: AskAnswerProblem }>();
  const [filled, setFilled] = useState<{ before: Answers; index: number; count: number }>();
  const [failure, setFailure] = useState("");
  const [busy, setBusy] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const timer = useRef<number>(undefined);
  const request = useRef<{ content: string; id: string }>(undefined);
  /** Set while the form shows another answer and the draft still holds what this person wrote. */
  const aside = useRef(false);
  // Read by the delayed move, whose render does not know the choice that started it.
  const latest = useRef(answers);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  const index = Math.min(at, Math.max(questions.length - 1, 0));
  const question = questions[index];
  const last = index === questions.length - 1;
  // About a price that is a colleague's to decide about, they read the questions and send nothing.
  const form = !ask.ownOnly && (ask.state === "open" || (editing && !ask.locked && ask.state === "answered"));
  // A yes/no ask is titled by its question, which is already on screen: name the issue instead.
  // Without its own title a set is named after its first question, which stands right below.
  const title = questions[0]?.prompt.startsWith(ask.title) ? ticket.title : ask.title;

  const draftOf = (next: Answers, position: number, changing: boolean, instead: number | null): AnswerDraft =>
    ({ answers: next, index: position, replaces: instead, ...(changing ? { editing: true } : {}) });
  function keep(next: Answers, position: number, changing = editing, instead = replaces) {
    aside.current = false;
    latest.current = next;
    setAnswers(next);
    setUnsent(true);
    setSaved(saveAnswerDraft(customerId, askId, draftOf(next, position, changing, instead)));
  }

  /** Moves to a question and puts focus on it. */
  function goTo(position: number) {
    window.clearTimeout(timer.current);
    setAt(position);
    if (!aside.current && Object.keys(latest.current).length) saveAnswerDraft(customerId, askId, draftOf(latest.current, position, editing, replaces));
    requestAnimationFrame(() => {
      body.current?.scrollTo({ top: 0 });
      heading.current?.focus({ preventScroll: true });
    });
  }

  function change(answer: AskAnswer) {
    window.clearTimeout(timer.current);
    setError(undefined);
    setFilled(undefined);
    setFailure("");
    keep({ ...answers, [answer.questionId]: answer }, index);
  }

  function picked(choice: string, byPointer: boolean) {
    const noteOpen = noteFor === question.id || Boolean(answers[question.id]?.note);
    // With a page beside it, the choice first shows there what it does.
    if (!ask.pageId && shouldAdvance({ type: question.answer, choice, byPointer, noteOpen, last })) {
      timer.current = window.setTimeout(() => goTo(index + 1), ADVANCE_PAUSE);
    }
  }

  function takeRecommended() {
    const result = fillRecommended(questions, answers);
    setFilled({ before: answers, index, count: result.filled });
    setError(undefined);
    keep(result.answers, result.index);
    goTo(result.index);
  }

  async function send() {
    window.clearTimeout(timer.current);
    const problem = firstProblem(questions, answers);
    if (problem) {
      setError({ id: questions[problem.index].id, problem: problem.problem });
      goTo(problem.index);
      return;
    }
    await deliver(collectAnswers(questions, answers));
  }

  async function deliver(list: AskAnswer[]) {
    const content = JSON.stringify(list);
    // A retry of the same answers replays instead of counting as a change.
    if (request.current?.content !== content) request.current = { content, id: crypto.randomUUID() };
    setBusy(true);
    setFailure("");
    try {
      const done = await actions.answer({ id: ask.id, answers: list, requestId: request.current.id, replaces });
      setReplaces(lastGiven(done));
      setUnsent(false);
      clearAnswerDraft(customerId, askId);
      forgetAnswer(ask.id);
      setSaved(false);
      setFilled(undefined);
      setEditing(false);
    } catch (err) {
      // Withdrawn or locked: the live ask already shows it; say why nothing was sent.
      const code = errorCode(err);
      if (code === "ASK_WITHDRAWN" || code === "ASK_LOCKED") toast.info(localizeError(err, t));
      // The colleague's answer comes up by itself, with these ones under it.
      else if (code === "ASK_ANSWERED") {
        setEditing(false);
        setFailure(colleagues.answeredFirst);
      } else setFailure(code === "PRICE_OWN_PERSON" ? colleagues.price(ask.priceBy ?? "") : localizeError(err, t));
    }
    setBusy(false);
  }

  /** Begins with the answer that stands, or with what this person wrote before somebody else answered. */
  function startChange(from: Answers) {
    setEditing(true);
    setFailure("");
    setReplaces(given);
    setAt(0);
    // Their own unsent words stay kept until they edit what stands here instead.
    if (unsent && !sameAnswers(questions, answers, from)) {
      aside.current = true;
      latest.current = from;
      setAnswers(from);
    } else keep(from, 0, true, given);
    requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
  }

  const shown = form ? answers : answersById(ask.answers);
  const pane = ask.pageId && <AnswerPage ticketId={ticket._id} pageId={ask.pageId} questions={questions} answers={Object.values(shown).filter(answer => answer !== undefined)} look={form ? question?.id : undefined} />;

  const next = nextAsk(waiting.results, ask.id);
  const onward = next ? <Button type="button" className="ml-auto" onClick={() => onNext(next.ticketId, next.askId)}>
    {copy.next}<ArrowRight aria-hidden />
  </Button> : <Button type="button" className="ml-auto" onClick={onBack}><Check aria-hidden />{copy.done}</Button>;

  if (ask.state === "withdrawn") {
    // The questions are gone, and what somebody wrote for them is still theirs to read and copy.
    const written = unsent ? ownWords(answers) : [];
    return <Shell title={ticket.title} onBack={onBack} onConversation={onConversation} footer={onward}>
      <Notice tone="info" focus>{copy.withdrawnLine}</Notice>
      {written.length > 0 && <NotSent>{written.map((words, position) => <p key={position} className="whitespace-pre-wrap text-sm">{words}</p>)}</NotSent>}
    </Shell>;
  }

  // A LINE group answers without a name.
  const by = ask.by ?? ask.lineName;
  // A price is one decision: what for how much, then yes or no.
  if (ask.price) {
    const said = answersById(ask.answers)[PAGE_START];
    const note = answers[PAGE_START]?.note ?? "";
    const yes = said?.choices?.[0] === PAGE_START_YES;
    return <Shell title={ticket.title} onBack={onBack} onConversation={onConversation} footer={<>
      {failure && <Notice className="w-full">{failure}</Notice>}
      {form ? <YesNoButtons busy={busy} onAnswer={yes => {
        const why = yes ? "" : note.trim();
        void deliver([{ questionId: PAGE_START, choices: [yes ? PAGE_START_YES : "no"], ...(why ? { note: why } : {}) }]);
      }} /> : <>
        {ask.state === "answered" && !ask.locked && !ask.ownOnly && <Button type="button" variant="ghost" onClick={() => startChange(answersById(ask.answers))}><Undo2 aria-hidden />{copy.change}</Button>}
        {onward}
      </>}
    </>}>
      <PriceFacts price={ask.price} />
      {ask.priceBy !== undefined && <p className="text-sm text-muted-foreground">{colleagues.price(ask.priceBy)}</p>}
      {form ? <>
        <p ref={heading} tabIndex={-1} className="text-base font-semibold outline-none">{questions[0] && inOneLanguage(questions[0].prompt, language)}</p>
        <Field label={priceWords.reason}>
          <Textarea rows={2} value={note} maxLength={ASK_LIMITS.note} onChange={event => change({ questionId: PAGE_START, ...(event.target.value ? { note: event.target.value } : {}) })} />
        </Field>
      </> : ask.state === "answered" && <div role="status" tabIndex={-1} ref={focusOnMount} className="space-y-1 outline-none">
        {ask.locked && <Notice tone="info">{copy.lockedLine}</Notice>}
        <p className="font-semibold">{by !== undefined ? `${colleagues.answeredBy(by)}: ${yes ? copy.yes : copy.no}` : yes ? priceWords.saidYes : priceWords.saidNo}</p>
        {said?.note && <p className="whitespace-pre-wrap text-sm text-muted-foreground">{said.note}</p>}
      </div>}
      {!form && unsent && note.trim() && note.trim() !== said?.note && <NotSent><p className="whitespace-pre-wrap text-sm">{note}</p></NotSent>}
    </Shell>;
  }

  if (!form) {
    // Also when the answer that stands came from this person's own LINE group or their other phone.
    const mine = unsent && !sameAnswers(questions, answers, answersById(ask.answers));
    return <Shell title={title} pane={pane} onBack={onBack} onConversation={onConversation} footer={<>
      {failure && <Notice className="w-full">{failure}</Notice>}
      {ask.state === "answered" && !ask.locked && !ask.ownOnly && <Button type="button" variant="ghost" onClick={() => startChange(answersById(ask.answers))}><Undo2 aria-hidden />{copy.change}</Button>}
      {onward}
    </>}>
      <div className="space-y-3">
        {ask.locked && <Notice tone="info">{copy.lockedLine}</Notice>}
        {ask.ownOnly && <p tabIndex={-1} ref={ask.state === "open" ? focusOnMount : undefined} className="text-xs text-muted-foreground outline-none">{colleagues.price(ask.priceBy ?? "")}</p>}
        {ask.state === "open" ? <QuestionsToRead questions={questions} /> : <Summary questions={questions} answers={answersById(ask.answers)} by={by} />}
        {mine && <NotSent>
          <AnswerList questions={questions} answers={answers} />
          {!ask.locked && !ask.ownOnly && <Button type="button" variant="outline" onClick={() => startChange(answers)}>{colleagues.useMine}</Button>}
        </NotSent>}
      </div>
    </Shell>;
  }
  if (!question) return <Shell title={title} onBack={onBack}><Loading /></Shell>;

  const toFill = recommendable(questions, answers);
  const noteOpen = noteFor === question.id || Boolean(answers[question.id]?.note);
  return <Shell title={title} pane={pane} onBack={onBack} onConversation={onConversation} bodyRef={body}
    sub={<>
      {ask.neededBy !== undefined && ask.state === "open" && <NeededBy at={ask.neededBy} />}
      {saved && <span role="status" className="inline-flex items-center gap-0.5"><Check aria-hidden className="size-3" />{copy.saved}</span>}
    </>}
    progress={questions.length > 1 && <nav aria-label={copy.questions}>
      <ol className="flex flex-wrap gap-x-1">
        {questions.map((item, position) => {
          const done = hasAnswer(answers[item.id]);
          const current = position === index;
          return <li key={item.id} className="min-w-control flex-1">
            {/* The bar is thin; the button around it is a full control. */}
            <Button type="button" variant="ghost" className="w-full px-0 hover:bg-transparent"
              aria-current={current ? "step" : undefined}
              aria-label={fill(copy.questionNumber, { n: position + 1 }) + (done ? `, ${copy.answeredMark}` : "")}
              onClick={() => { setError(undefined); goTo(position); }}>
              <span aria-hidden className={cn("w-full rounded-full transition-colors", forcedBar, current ? "h-2 bg-primary forced-colors:bg-[Highlight]" : cn("h-1", done ? "bg-tone-emerald forced-colors:bg-[CanvasText]" : "bg-muted-foreground/30 forced-colors:bg-[GrayText]"))} />
            </Button>
          </li>;
        })}
      </ol>
    </nav>}
    footer={<>
      {filled && <div role="status" className="flex w-full items-center justify-between gap-2 text-sm">
        <span>{fill(copy.filled, { n: filled.count })}</span>
        <Button type="button" variant="ghost" onClick={() => { keep(filled.before, filled.index); setFilled(undefined); goTo(filled.index); }}>{t("undo")}</Button>
      </div>}
      {failure && <Notice className="w-full">{failure}</Notice>}
      {/* A written answer already has room for everything. */}
      {!noteOpen && question.answer !== "text" && <Button type="button" variant="ghost" className="px-2 text-muted-foreground" onClick={() => {
        window.clearTimeout(timer.current);
        setNoteFor(question.id);
        requestAnimationFrame(() => body.current?.querySelector<HTMLElement>("[data-answer-note]")?.focus());
      }}><NotebookPen aria-hidden /><span className="max-[359px]:sr-only">{copy.addNote}</span></Button>}
      {toFill >= 2 && recommendable([question], answers) > 0 && <Button type="button" variant="text" wrap onClick={takeRecommended}>
        <Star aria-hidden />{copy.useRecommended}
      </Button>}
      {last
        ? <Button type="button" className="ml-auto" busy={busy} onClick={() => void send()}>{copy.send}<ArrowRight aria-hidden /></Button>
        : <Button type="button" className="ml-auto" onClick={() => { setError(undefined); goTo(index + 1); }}>{copy.next}<ArrowRight aria-hidden /></Button>}
    </>}>
    {ask.priceBy !== undefined && <p className="text-xs text-muted-foreground">{colleagues.price(ask.priceBy)}</p>}
    <QuestionView key={question.id} question={question} answer={answers[question.id]} onChange={change} onPick={picked}
      noteOpen={noteFor === question.id} headingRef={heading}
      error={error?.id === question.id ? problemText(error.problem, question, copy) : undefined} />
  </Shell>;
}

/** What was written here and never went. */
function NotSent({ children }: { children: ReactNode }) {
  return <section className="space-y-1 border-t pt-3">
    <h3 className="text-sm font-semibold">{useColleagueCopy().notSent}</h3>
    {children}
  </section>;
}

/** Questions that somebody else answers: what is asked and what there is to choose from. */
function QuestionsToRead({ questions }: { questions: AskQuestion[] }) {
  const copy = useQuestionCopy();
  return <ul className="divide-y">{questions.map(question => <li key={question.id} className="space-y-2 py-2.5 first:pt-0">
    {question.case && <Example example={question.case} />}
    <p className="text-base font-semibold leading-snug">{question.prompt}</p>
    {question.options.length > 0 && <ul className="list-disc space-y-1 ps-5 text-sm">{question.options.map(option => <li key={option.id}>
      {optionLabel(option, copy)}{option.hint && <span className="text-muted-foreground"> · {option.hint}</span>}
      {option.example && <div className="pt-1"><Example example={option.example} /></div>}
    </li>)}</ul>}
  </li>)}</ul>;
}

/** What was sent: the question, the answer and the picture of it when there was one. */
function Summary({ questions, answers, by }: { questions: AskQuestion[]; answers: Answers; /** Somebody else of the same customer. */ by?: string }) {
  const copy = useQuestionCopy(), colleagues = useColleagueCopy();
  return <div className="space-y-2">
    <p tabIndex={-1} ref={focusOnMount} className="flex items-center justify-center gap-2 text-lg font-semibold text-tone-emerald outline-none">
      <Check aria-hidden className="size-6 rounded-full border-2 border-current p-0.5" />{by !== undefined ? colleagues.answeredBy(by) : copy.sent}
    </p>
    <AnswerList questions={questions} answers={answers} />
  </div>;
}

function AnswerList({ questions, answers }: { questions: AskQuestion[]; answers: Answers }) {
  const words = answerWords(useQuestionCopy());
  return <ul className="divide-y">{questions.map(question => {
      const answer = answers[question.id];
      // Code is worth seeing again; a flow would only repeat the answer's own words.
      const example = question.options.find(option => answer?.choices?.includes(option.id) && option.example?.kind === "code")?.example;
      return <li key={question.id} className="flex min-w-0 items-center gap-3 py-2">
        <div className="min-w-0 flex-1">
          <p className="line-clamp-2 text-xs text-muted-foreground">{question.prompt}</p>
          <p className="whitespace-pre-wrap text-sm font-semibold">{answerText(question, answer, words)}</p>
          {answer?.note && <p className="whitespace-pre-wrap text-xs text-muted-foreground">{answer.note}</p>}
        </div>
        {example && <ExamplePreview thumbnail kind={example.kind} text={previewText(example)} className="h-14 w-32 shrink-0 rounded-lg p-1.5" />}
      </li>;
    })}</ul>;
}
