import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Dialog, DialogFooter } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { Segmented } from "@/components/ui/segmented";
import { Select } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/lib/i18n";
import { ANSWER_LIMITS, pageToSave, type AnswerLanguages } from "../../../shared/line-answers";
import type { LineLocale } from "../../../shared/line-messages";
import { useAnswerPages, useReadyActions, type ReadyAnswer } from "./adapters/ready";
import { answerProblem, stepLines, useAnswerCopy } from "./answer-copy";

export type AnswerDraft = AnswerLanguages & { id?: Id<"lineAnswers">; pageId?: Id<"ticketPages">; page?: ReadyAnswer["page"] };

type Typed = { question: string; answer: string; steps: string };
const typed = (words: AnswerLanguages[LineLocale]): Typed => ({ question: words?.question ?? "", answer: words?.answer ?? "", steps: words?.steps.join("\n") ?? "" });
const empty = (words: Typed) => !words.question.trim() && !words.answer.trim() && !words.steps.trim();

/** One ready answer, in Thai, English or both. `from` is the question it was first written for. */
export function AnswerEditor({ projectId, initial, from, close }: {
  projectId: Id<"projects">; initial?: AnswerDraft; from?: Id<"lineQuestions">; close: () => void;
}) {
  const copy = useAnswerCopy();
  const { language } = useI18n();
  const pages = useAnswerPages(projectId);
  const { save } = useReadyActions();
  const [locale, setLocale] = useState<LineLocale>(initial?.[language] ? language : initial?.th ? "th" : initial?.en ? "en" : language);
  const [words, setWords] = useState<Record<LineLocale, Typed>>({ th: typed(initial?.th), en: typed(initial?.en) });
  const [pageId, setPageId] = useState<string>(initial?.pageId ?? "");
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const shown = words[locale];
  // What was said about the old words goes as soon as they change.
  const set = (part: Partial<Typed>) => { setProblem(undefined); setWords(old => ({ ...old, [locale]: { ...old[locale], ...part } })); };
  // The page an answer has stays until staff choose another, also when the list does not hold it.
  const kept = initial?.id ? initial.pageId : undefined;
  const chosen = pageToSave(pageId, kept, pages);
  const unlisted = kept && !pages?.some(item => item.id === kept) ? kept : undefined;
  const titled = (title: NonNullable<ReadyAnswer["page"]>["title"]) => typeof title === "string" ? title : title?.[language];

  function submit(event: FormEvent) {
    event.preventDefault();
    const written = (["th", "en"] as const).filter(item => !empty(words[item]));
    if (!written.length || written.some(item => !words[item].question.trim() || !words[item].answer.trim())) return setProblem(copy.both);
    if (written.some(item => stepLines(words[item].steps).length > ANSWER_LIMITS.steps)) return setProblem(copy.tooManySteps);
    const wording = (item: LineLocale) => written.includes(item) ? { question: words[item].question, answer: words[item].answer, steps: stepLines(words[item].steps) } : undefined;
    setBusy(true);
    setProblem(undefined);
    void save({ projectId, id: initial?.id, th: wording("th"), en: wording("en"), pageId: chosen, from }).then(saved => {
      toast.success(saved.on || initial?.id ? copy.saved : copy.savedOff);
      close();
    }, error => { setProblem(answerProblem(copy, error)); setBusy(false); });
  }

  return <Dialog open onOpenChange={close} dismissible={!busy} title={initial?.id ? copy.changeTitle : copy.addTitle}>
    <form className="grid gap-3" onSubmit={submit}>
      <Segmented label={copy.language} value={locale} onChange={setLocale} options={[{ value: "th", label: "ไทย", lang: "th" }, { value: "en", label: "English", lang: "en" }]} />
      <Field label={copy.question}><Input lang={locale} maxLength={ANSWER_LIMITS.question} value={shown.question} onChange={event => set({ question: event.target.value })} /></Field>
      <Field label={copy.answer}><Textarea grow lang={locale} maxLength={ANSWER_LIMITS.answer} value={shown.answer} onChange={event => set({ answer: event.target.value })} /></Field>
      <Field label={copy.steps} hint={copy.stepsHint}><Textarea grow lang={locale} value={shown.steps} onChange={event => set({ steps: event.target.value })} /></Field>
      <Field label={copy.page}><Select value={chosen ?? ""} disabled={!pages} onChange={event => setPageId(event.target.value)}>
        <option value="">{copy.noPage}</option>
        {unlisted && <option value={unlisted}>{titled(initial?.page?.title) ?? copy.thisPage}</option>}
        {pages?.map(item => <option key={item.id} value={item.id}>{item.reference} · {titled(item.title)}</option>)}
      </Select></Field>
      {initial?.page?.why && chosen === kept && <Notice tone="warning" role={undefined}>{copy.pageWhy[initial.page.why]}</Notice>}
      {problem && <Notice>{problem}</Notice>}
      <DialogFooter onCancel={close} busy={busy}>
        {/* A page picked for a new answer is only known to be good once the list is here. */}
        <Button type="submit" busy={busy} disabled={!pages && !!pageId && pageId !== kept}>{copy.save}</Button>
      </DialogFooter>
    </form>
  </Dialog>;
}
