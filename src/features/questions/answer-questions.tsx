/** The controls around the question that is being answered. */
// Not compiled: on a form this small, the memo code costs more to download than it saves.
"use no memo";
import { ArrowRight, NotebookPen, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { hasAnswer, recommendable } from "./answer-logic";
import { Failure } from "./answer-shell";
import { fill, useQuestionCopy } from "./question-copy";
import type { useAnswer } from "./use-answer";
import type { useQuestionFlow } from "./use-question-flow";

type Props = { answer: ReturnType<typeof useAnswer>; flow: ReturnType<typeof useQuestionFlow> };

/** High-contrast modes drop backgrounds, and these bars are nothing else. */
const forcedBar = "forced-colors:[forced-color-adjust:none]";

/** One bar for each question, which also goes there. */
export function QuestionProgress({ answer: { questions, answers, index }, flow }: Props) {
  const copy = useQuestionCopy();
  return <nav aria-label={copy.questions}>
    <ol className="flex flex-wrap gap-x-1">
      {questions.map((item, position) => {
        const done = hasAnswer(answers[item.id]);
        const current = position === index;
        return <li key={item.id} className="min-w-control flex-1">
          {/* The bar is thin; the button around it is a full control. */}
          <Button type="button" variant="ghost" className="w-full px-0 hover:bg-transparent"
            aria-current={current ? "step" : undefined}
            aria-label={fill(copy.questionNumber, { n: position + 1 }) + (done ? `, ${copy.answeredMark}` : "")}
            onClick={() => flow.step(position)}>
            <span aria-hidden className={cn("w-full rounded-full transition-colors", forcedBar, current ? "h-2 bg-primary forced-colors:bg-[Highlight]" : cn("h-1", done ? "bg-tone-emerald forced-colors:bg-[CanvasText]" : "bg-muted-foreground/30 forced-colors:bg-[GrayText]"))} />
          </Button>
        </li>;
      })}
    </ol>
  </nav>;
}

export function QuestionFooter({ answer: { questions, answers, index, failure, busy }, flow }: Props) {
  const { t } = useI18n();
  const copy = useQuestionCopy();
  const { question, last, filled } = flow;
  const toFill = recommendable(questions, answers);
  const noteOpen = flow.noteFor === question.id || Boolean(answers[question.id]?.note);
  return <>
    {filled && <div role="status" className="flex w-full items-center justify-between gap-2 text-sm">
      <span>{fill(copy.filled, { n: filled.count })}</span>
      <Button type="button" variant="ghost" onClick={flow.undoRecommended}>{t("undo")}</Button>
    </div>}
    <Failure text={failure} />
    {/* A written answer already has room for everything. */}
    {!noteOpen && question.answer !== "text" && <Button type="button" variant="ghost" className="px-2 text-muted-foreground" onClick={flow.openNote}>
      <NotebookPen aria-hidden /><span className="max-[359px]:sr-only">{copy.addNote}</span>
    </Button>}
    {toFill >= 2 && recommendable([question], answers) > 0 && <Button type="button" variant="text" wrap onClick={flow.takeRecommended}>
      <Star aria-hidden />{copy.useRecommended}
    </Button>}
    {last
      ? <Button type="button" className="ml-auto" busy={busy} onClick={() => void flow.send()}>{copy.send}<ArrowRight aria-hidden /></Button>
      : <Button type="button" className="ml-auto" onClick={() => flow.step(index + 1)}>{copy.next}<ArrowRight aria-hidden /></Button>}
  </>;
}
