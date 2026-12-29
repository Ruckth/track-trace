import { useState } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button, IconButton } from "@/components/ui/button";
import { Choice } from "@/components/ui/choice";
import { Disclosure } from "@/components/ui/disclosure";
import { Rows, Section } from "@/components/ui/section";
import { useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import type { ProjectSummary } from "@/lib/types";
import { wordingIn } from "../../../shared/line-answers";
import { useReadyActions, useReadyAnswers, type ReadyAnswer } from "./adapters/ready";
import { answerProblem, useAnswerCopy } from "./answer-copy";
import { AnswerEditor, type AnswerDraft } from "./answer-editor";

/** A longer list starts folded, so the parts below it stay near. */
const SHOWN = 5;

/**
 * On the LINE page and in the Project menu: the questions that wait for somebody, the plain list of ready
 * answers with where each is offered, and what customers searched for in vain.
 */
export function ReadyAnswers({ project, ask, untitled = false }: {
  project: ProjectSummary; ask: (id: string) => void; /** Its window says what it is. */ untitled?: boolean;
}) {
  const copy = useAnswerCopy();
  const { language, formatDate } = useI18n();
  const list = useReadyAnswers(project._id);
  const { setOn, setInApp, remove, restore } = useReadyActions();
  const [editing, setEditing] = useState<AnswerDraft | true>();
  if (!list) return null;
  const run = (work: Promise<unknown>) => void work.catch(error => toast.error(answerProblem(copy, error)));
  const draft = ({ id, th, en, page }: ReadyAnswer): AnswerDraft => ({ id, th, en, pageId: page?.id, page });
  const answers = <Rows aria-label={copy.title} className="border-b-0">{list.answers.map(answer => {
    const { question } = wordingIn(answer, language);
    return <li key={answer.id} className="flex items-center gap-1 py-1.5">
      <div className="min-w-0 flex-1">
        <p className="text-sm [overflow-wrap:anywhere]">{question}</p>
        <div className="flex flex-wrap items-center gap-x-4">
          {list.line && <Choice role="switch" checked={answer.on} aria-label={copy.on(question)} detail={copy.stats(answer.sent, answer.helped)}
            onChange={event => run(setOn({ id: answer.id, on: event.target.checked }))}>{copy.inLine}</Choice>}
          <Choice role="switch" checked={answer.inApp} aria-label={copy.showInApp(question)}
            detail={answer.inApp || answer.appOpened ? copy.appStats(answer.appOpened, answer.appHelped) : undefined}
            onChange={event => run(setInApp({ id: answer.id, inApp: event.target.checked }))}>{copy.inApp}</Choice>
        </div>
        {answer.page?.why && <p className="text-xs font-medium text-tone-amber">{copy.pageWhy[answer.page.why]}</p>}
      </div>
      <IconButton size="sm" label={copy.changeOne(question)} hint={copy.change} onClick={() => setEditing(draft(answer))}><Pencil aria-hidden /></IconButton>
      <IconButton size="sm" label={copy.remove(question)} onClick={() => run(remove({ id: answer.id }).then(() => {
        toast.success(copy.removed, { duration: 8_000, action: { label: copy.undo, onClick: () => run(restore({ id: answer.id })) } });
      }))}><Trash2 aria-hidden /></IconButton>
    </li>;
  })}</Rows>;

  return <Section as="section" className={cn("grid gap-2", untitled && "border-t-0 pt-0")}>
    <div className="flex items-center justify-between gap-2">
      {!untitled ? <h3 className="font-semibold">{copy.title}</h3> : <span />}
      <Button size="sm" variant="outline" onClick={() => setEditing(true)}>{copy.add}</Button>
    </div>
    {!!list.questions.length && <Rows aria-label={copy.waiting} className="border-b-0">{list.questions.map(question => <li key={question.id}>
      <button type="button" onClick={() => ask(question.id)} className="w-full px-1 py-2 text-left hover:bg-muted">
        <span className="line-clamp-2 text-sm font-medium [overflow-wrap:anywhere]">{question.text}</span>
        <span className="block text-xs text-muted-foreground">
          {[copy.waiting, question.chat, formatDate(question.at), question.again && copy.cameBack, question.failed && copy.notSent].filter(Boolean).join(" · ")}
        </span>
      </button>
    </li>)}</Rows>}
    {!list.answers.length ? <p className="text-sm text-muted-foreground">{copy.none}</p>
      : list.answers.length <= SHOWN ? answers
      : <Disclosure className="border-t" title={copy.all(list.answers.length)}>{answers}</Disclosure>}
    {!!list.misses.length && <div>
      <h4 className="text-xs font-semibold text-muted-foreground">{copy.misses}</h4>
      <p className="text-sm [overflow-wrap:anywhere]">{list.misses.map(miss => `${miss.word} (${miss.count})`).join(" · ")}</p>
    </div>}
    {editing && <AnswerEditor projectId={project._id} initial={editing === true ? undefined : editing} close={() => setEditing(undefined)} />}
  </Section>;
}
