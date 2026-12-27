import { useRef, useState, type FormEvent } from "react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { Button } from "@/components/ui/button";
import { Dialog, DialogFooter } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { Textarea } from "@/components/ui/textarea";
import { useI18n } from "@/lib/i18n";
import { errorCode } from "../../../shared/errors";
import { ANSWER_LIMITS, languageOf, type AnswerWords } from "../../../shared/line-answers";
import { useLineQuestion, useReadyActions } from "./adapters/ready";
import { answerProblem, stepLines, useAnswerCopy } from "./answer-copy";
import { AnswerEditor } from "./answer-editor";

/** A chat asked how. Nothing goes there until somebody taps Send here. */
export function AnswerQuestion({ id, close }: { id: string; close: () => void }) {
  const copy = useAnswerCopy();
  const { language, formatDate } = useI18n();
  const found = useLineQuestion(id);
  const { send } = useReadyActions();
  // `seen`: the version of the ready answer, and so of its page, that they pressed Change on.
  const [changed, setChanged] = useState<{ answer: string; steps: string; seen: number }>();
  const [written, setWritten] = useState({ answer: "", steps: "" });
  const [sent, setSent] = useState<AnswerWords & { projectId: Id<"projects">; question: string; from: Id<"lineQuestions"> }>();
  const [keeping, setKeeping] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  // State lags a second press by a render; this does not.
  const sending = useRef(false);

  const open = found && "text" in found ? found : undefined;
  const ready = open?.answer && !open.answer.gone ? open.answer : undefined;
  const typing = ready ? changed : written;
  const seen = changed?.seen ?? ready?.seen;
  // Read here: the compiler lifts what a helper reads into the render, where `open` may not be there yet.
  const reads = open?.locale;

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!open || open.held || sending.current) return;
    const words = typing && { answer: typing.answer.trim(), steps: stepLines(typing.steps) };
    if (words && !words.answer) return setProblem(copy.errors.INVALID_INPUT);
    if (words && words.steps.length > ANSWER_LIMITS.steps) return setProblem(copy.tooManySteps);
    sending.current = true;
    setBusy(true);
    setProblem(undefined);
    void send({ id: open.id, ...(ready ? { answerId: ready.id, seen } : {}), ...(words ? { words } : {}) }).then(result => {
      // Words of one's own can be kept for the next time somebody asks.
      if (!ready && words && result === "sent") setSent({ ...words, projectId: open.projectId, question: open.text, from: open.id });
      else {
        toast.success(result === "sent" ? copy.sentNow : copy.closed.sent);
        close();
      }
    }, error => {
      setProblem(answerProblem(copy, error));
      // The answer changed under their words: they look at it as it is now first.
      if (errorCode(error) === "LINE_ANSWER_CHANGED") setChanged(undefined);
      sending.current = false;
      setBusy(false);
    });
  }

  if (sent && keeping) {
    const locale = languageOf(sent.question);
    const words = { question: Array.from(sent.question.replace(/\s+/g, " ")).slice(0, ANSWER_LIMITS.question).join(""), answer: sent.answer, steps: sent.steps };
    return <AnswerEditor projectId={sent.projectId} from={sent.from} close={close} initial={{ [locale]: words }} />;
  }
  const fields = <Words extends { answer: string; steps: string }>(value: Words, set: (value: Words) => void) => <>
    <Field label={copy.answer}><Textarea grow lang={reads} maxLength={ANSWER_LIMITS.answer} value={value.answer} onChange={event => set({ ...value, answer: event.target.value })} /></Field>
    <Field label={copy.steps} hint={copy.stepsHint}><Textarea grow lang={reads} value={value.steps} onChange={event => set({ ...value, steps: event.target.value })} /></Field>
  </>;
  const notNow = <Button type="button" size="sm" variant="text" disabled={busy} onClick={close}>{copy.notNow}</Button>;

  return <Dialog open onOpenChange={close} dismissible={!busy} size="sm" title={copy.asks} description={found ? `${found.chat} · ${formatDate(found.at)}` : undefined}>
    {sent ? <div className="grid gap-3">
      <p role="status" className="text-sm">{copy.sentNow}</p>
      <DialogFooter>
        <Button type="button" size="sm" variant="outline" onClick={() => setKeeping(true)}>{copy.keep}</Button>
        <Button type="button" size="sm" onClick={close}>{copy.done}</Button>
      </DialogFooter>
    </div>
    : found === undefined ? <Loading rows={3} />
    : !open ? <p className="text-sm">{found ? copy.closed[found.state] : copy.gone}</p>
    : <form className="grid gap-3" onSubmit={submit}>
      <div>
        <p lang={languageOf(open.text)} className="whitespace-pre-wrap text-base font-medium [overflow-wrap:anywhere]">{open.text}</p>
        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
          {[open.asker, open.askerTeam && copy.team, open.issue && `${open.issue.reference} ${open.issue.title}`].filter(Boolean).join(" · ")}
        </p>
      </div>
      {open.again && <Notice tone="warning" role={undefined}>{copy.again}</Notice>}
      {open.failed && <Notice tone="warning" role={undefined}>{copy.failed}</Notice>}
      {open.held ? <Notice tone="warning" role={undefined}>{copy.held[open.held]}</Notice> : <>
        {open.answer?.gone && <Notice tone="warning" role={undefined}>{copy.answerGone[open.answer.gone]}</Notice>}
        {ready && !changed && <div className="border-t pt-3 text-sm [overflow-wrap:anywhere]" lang={open.locale}>
          <p className="font-medium">{ready.answer}</p>
          {!!ready.steps.length && <ol className="list-decimal pl-5">{ready.steps.map((step, index) => <li key={index}>{step}</li>)}</ol>}
        </div>}
        {ready && changed && fields(changed, setChanged)}
        {!ready && fields(written, setWritten)}
        <p className="text-xs text-muted-foreground">
          {ready?.page && !ready.page.why && ready.page.title !== undefined && <>{copy.withPage(typeof ready.page.title === "string" ? ready.page.title : ready.page.title[language])}<br /></>}
          {copy.buttons}
        </p>
        {ready?.page?.why && <Notice tone="warning" role={undefined}>{copy.pageWhy[ready.page.why]}</Notice>}
      </>}
      {problem && <Notice>{problem}</Notice>}
      <DialogFooter>
        {notNow}
        {!open.held && <>
          {ready && !changed && <Button type="button" size="sm" variant="outline" disabled={busy}
            onClick={() => setChanged({ answer: ready.answer, steps: ready.steps.join("\n"), seen: ready.seen })}>{copy.change}</Button>}
          <Button type="submit" size="sm" busy={busy} disabled={!ready && !written.answer.trim()}>{copy.send}</Button>
        </>}
      </DialogFooter>
    </form>}
  </Dialog>;
}
