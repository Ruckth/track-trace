/** Questions that are only read: answered, somebody else's to answer, or withdrawn. */
// Not compiled: on a form this small, the memo code costs more to download than it saves.
"use no memo";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/ui/notice";
import { answerText, optionLabel, type AskQuestion } from "../../../shared/customer-asks";
import { answersById, ownWords, sameAnswers, type Answers } from "./answer-logic";
import { focusOnMount, NotSent } from "./answer-shell";
import { useColleagueCopy } from "./colleague-copy";
import { answerWords, useQuestionCopy } from "./question-copy";
import { Example, ExamplePreview, previewText } from "./question-view";
import type { Ask, useAnswer } from "./use-answer";

type Answer = ReturnType<typeof useAnswer>;

export function ReadBody({ ask, answer, by }: { ask: Ask; answer: Answer; /** Somebody else of the same customer. */ by?: string }) {
  const copy = useQuestionCopy(), colleagues = useColleagueCopy();
  const { questions, answers } = answer;
  // Also when the answer that stands came from this person's own LINE group or their other phone.
  const mine = answer.unsent && !sameAnswers(questions, answers, answersById(ask.answers));
  return <div className="space-y-3">
    {ask.locked && <Notice tone="info">{copy.lockedLine}</Notice>}
    {ask.ownOnly && <p tabIndex={-1} ref={ask.state === "open" ? focusOnMount : undefined} className="text-xs text-muted-foreground outline-none">{colleagues.price(ask.priceBy ?? "")}</p>}
    {ask.state === "open" ? <QuestionsToRead questions={questions} /> : <Summary questions={questions} answers={answersById(ask.answers)} by={by} />}
    {mine && <NotSent>
      <AnswerList questions={questions} answers={answers} />
      {!ask.locked && !ask.ownOnly && <Button type="button" variant="outline" onClick={() => answer.startChange(answers)}>{colleagues.useMine}</Button>}
    </NotSent>}
  </div>;
}

/** The questions are gone, and what somebody wrote for them is still theirs to read and copy. */
export function WithdrawnBody({ answer }: { answer: Answer }) {
  const copy = useQuestionCopy();
  const written = answer.unsent ? ownWords(answer.answers) : [];
  return <>
    <Notice tone="info" focus>{copy.withdrawnLine}</Notice>
    {written.length > 0 && <NotSent>{written.map((words, position) => <p key={position} className="whitespace-pre-wrap text-sm">{words}</p>)}</NotSent>}
  </>;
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
