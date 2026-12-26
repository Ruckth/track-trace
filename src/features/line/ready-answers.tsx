import { useState } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button, IconButton } from "@/components/ui/button";
import { Choice } from "@/components/ui/choice";
import { Rows } from "@/components/ui/section";
import { useI18n } from "@/lib/i18n";
import type { ProjectSummary } from "@/lib/types";
import { wordingIn } from "../../../shared/line-answers";
import { useReadyActions, useReadyAnswers, type ReadyAnswer } from "./adapters/ready";
import { answerProblem, useAnswerCopy } from "./answer-copy";
import { AnswerEditor, type AnswerDraft } from "./answer-editor";

/** On the LINE page: the questions that wait for somebody, and the plain list of ready answers. */
export function ReadyAnswers({ project, ask }: { project: ProjectSummary; ask: (id: string) => void }) {
  const copy = useAnswerCopy();
  const { language, formatDate } = useI18n();
  const list = useReadyAnswers(project._id);
  const { setOn, remove, restore } = useReadyActions();
  const [editing, setEditing] = useState<AnswerDraft | true>();
  if (!list) return null;
  const run = (work: Promise<unknown>) => void work.catch(error => toast.error(answerProblem(copy, error)));
  const draft = ({ id, th, en, page }: ReadyAnswer): AnswerDraft => ({ id, th, en, pageId: page?.id });

  return <section className="grid gap-2">
    <div className="flex items-center justify-between gap-2">
      <h3 className="font-semibold">{copy.title}</h3>
      <Button size="sm" variant="outline" onClick={() => setEditing(true)}>{copy.add}</Button>
    </div>
    {!!list.questions.length && <Rows aria-label={copy.waiting} className={list.answers.length ? "border-b-0" : undefined}>{list.questions.map(question => <li key={question.id}>
      <button type="button" onClick={() => ask(question.id)} className="w-full px-1 py-2 text-left hover:bg-muted">
        <span className="line-clamp-2 text-sm font-medium [overflow-wrap:anywhere]">{question.text}</span>
        <span className="block text-xs text-muted-foreground">
          {[copy.waiting, question.chat, formatDate(question.at), question.again && copy.cameBack, question.failed && copy.notSent].filter(Boolean).join(" · ")}
        </span>
      </button>
    </li>)}</Rows>}
    {!list.answers.length ? <p className="text-sm text-muted-foreground">{copy.none}</p> : <Rows aria-label={copy.title}>{list.answers.map(answer => {
      const { question } = wordingIn(answer, language);
      return <li key={answer.id} className="flex items-center gap-1 py-1.5">
        <Choice role="switch" className="shrink-0" checked={answer.on} aria-label={copy.on(question)}
          onChange={event => run(setOn({ id: answer.id, on: event.target.checked }))}>{null}</Choice>
        <div className="min-w-0 flex-1">
          <p className="text-sm [overflow-wrap:anywhere]">{question}</p>
          <p className="text-xs text-muted-foreground">{copy.stats(answer.sent, answer.helped)}</p>
          {answer.page?.why && <p className="text-xs font-medium text-tone-amber">{copy.pageWhy[answer.page.why]}</p>}
        </div>
        <IconButton size="sm" label={copy.changeOne(question)} hint={copy.change} onClick={() => setEditing(draft(answer))}><Pencil aria-hidden /></IconButton>
        <IconButton size="sm" label={copy.remove(question)} onClick={() => run(remove({ id: answer.id }).then(() => {
          toast.success(copy.removed, { duration: 8_000, action: { label: copy.undo, onClick: () => run(restore({ id: answer.id })) } });
        }))}><Trash2 aria-hidden /></IconButton>
      </li>;
    })}</Rows>}
    {editing && <AnswerEditor projectId={project._id} initial={editing === true ? undefined : editing} close={() => setEditing(undefined)} />}
  </section>;
}
