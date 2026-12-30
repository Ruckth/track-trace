/** A price is one decision: what for how much, then yes or no. */
// Not compiled: on a form this small, the memo code costs more to download than it saves.
"use no memo";
import { Field } from "@/components/ui/field";
import { Notice } from "@/components/ui/notice";
import { Textarea } from "@/components/ui/textarea";
import { priceCopy } from "@/features/quotes/price-copy";
import { PriceFacts } from "@/features/quotes/price-facts";
import { useCopy, useI18n } from "@/lib/i18n";
import { PAGE_START, PAGE_START_YES } from "../../../shared/page-questions";
import { ASK_LIMITS } from "../../../shared/customer-asks";
import { inOneLanguage } from "../../../shared/price-ask";
import { answersById, type Answers } from "./answer-logic";
import { Failure, focusOnMount, NotSent } from "./answer-shell";
import { useColleagueCopy } from "./colleague-copy";
import { useQuestionCopy } from "./question-copy";
import type { Ask, useAnswer } from "./use-answer";
import { YesNoButtons } from "./yes-no-buttons";

type Answer = ReturnType<typeof useAnswer>;
const reasonIn = (answers: Answers) => answers[PAGE_START]?.note ?? "";

export function PriceButtons({ answer }: { answer: Answer }) {
  return <>
    <Failure text={answer.failure} />
    <YesNoButtons busy={answer.busy} onAnswer={yes => {
      const why = yes ? "" : reasonIn(answer.answers).trim();
      void answer.deliver([{ questionId: PAGE_START, choices: [yes ? PAGE_START_YES : "no"], ...(why ? { note: why } : {}) }]);
    }} />
  </>;
}

export function PriceBody({ ask, price, answer, by }: { ask: Ask; price: NonNullable<Ask["price"]>; answer: Answer; /** Somebody else of the same customer. */ by?: string }) {
  const { language } = useI18n();
  const copy = useQuestionCopy(), colleagues = useColleagueCopy(), priceWords = useCopy(priceCopy);
  const { form, questions, answers, unsent, headingRef } = answer;
  const said = answersById(ask.answers)[PAGE_START];
  const yes = said?.choices?.[0] === PAGE_START_YES;
  const note = reasonIn(answers);
  return <>
    <PriceFacts price={price} />
    {ask.priceBy !== undefined && <p className="text-sm text-muted-foreground">{colleagues.price(ask.priceBy)}</p>}
    {form ? <>
      <p ref={headingRef} tabIndex={-1} className="text-base font-semibold outline-none">{questions[0] && inOneLanguage(questions[0].prompt, language)}</p>
      <Field label={priceWords.reason}>
        <Textarea rows={2} value={note} maxLength={ASK_LIMITS.note} onChange={event => answer.write({ questionId: PAGE_START, ...(event.target.value ? { note: event.target.value } : {}) })} />
      </Field>
    </> : ask.state === "answered" && <div role="status" tabIndex={-1} ref={focusOnMount} className="space-y-1 outline-none">
      {ask.locked && <Notice tone="info">{copy.lockedLine}</Notice>}
      <p className="font-semibold">{by !== undefined ? `${colleagues.answeredBy(by)}: ${yes ? copy.yes : copy.no}` : yes ? priceWords.saidYes : priceWords.saidNo}</p>
      {said?.note && <p className="whitespace-pre-wrap text-sm text-muted-foreground">{said.note}</p>}
    </div>}
    {!form && unsent && note.trim() && note.trim() !== said?.note && <NotSent><p className="whitespace-pre-wrap text-sm">{note}</p></NotSent>}
  </>;
}
