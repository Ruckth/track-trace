import { BellRing, Braces, Check, CircleCheck, CircleSlash, Clock, Eye, EyeOff, Lock, PenLine, Pencil, Plus } from "lucide-react";
import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button, IconButton } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Disclosure } from "@/components/ui/disclosure";
import { Notice } from "@/components/ui/notice";
import { Surface } from "@/components/ui/surface";
import { localizeError, useI18n } from "@/lib/i18n";
import type { Ticket } from "@/lib/types";
import { cn } from "@/lib/utils";
import { answersData, ASK_LIMITS, ASK_OTHER, ASK_UNSURE, optionLabel, type AskAnswer, type AskQuestion } from "../../../shared/customer-asks";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import { useStaffAskActions, useStaffAskList, type StaffAsk } from "./adapters/staff-asks";
import { NeededBy } from "./needed-by-chip";
import type { EditorDraft } from "./question-editor";
import { editorContent, emptyContent } from "./question-editor-model";
import { useStaffQuestionCopy } from "./staff-question-copy";

const loadEditor = () => import("./question-editor");
const QuestionEditor = lazy(() => loadEditor().then(module => ({ default: module.QuestionEditor })));

/** A Ticket that stops being readable takes its questions with it, not the screen. */
class Quiet extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? null : this.props.children; }
}

/** Customer questions in the staff Ticket detail, above the conversation. */
export function StaffAsks({ ticket }: { ticket: Ticket }) {
  if (!ticket.hasCustomerOwner || ticket.lifecycle !== "active") return null;
  return <Quiet key={ticket._id}><AskBlock ticket={ticket} /></Quiet>;
}

function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function AskBlock({ ticket }: { ticket: Ticket }) {
  const { t } = useI18n();
  const copy = useStaffQuestionCopy();
  const asks = useStaffAskList(ticket._id);
  const actions = useStaffAskActions();
  const now = useNow();
  const [editor, setEditor] = useState<EditorDraft | null>(null);
  const [opening, setOpening] = useState<string>();
  const section = useRef<HTMLElement>(null);
  const resolved = ticket.status === "done";
  const open = asks?.filter(ask => ask.state === "open") ?? [];
  const answered = asks?.filter(ask => ask.state === "answered").sort((a, b) => b.answeredAt! - a.answeredAt!) ?? [];
  const drafts = asks?.filter(ask => ask.state === "draft") ?? [];
  const confirmed = resolved && ticket.customerCheck === "confirmed";
  const canCreate = !resolved && asks !== undefined;
  // The editor is ready before it is asked for, so the first keys typed are not lost.
  useEffect(() => { if (canCreate) void loadEditor().catch(() => undefined); }, [canCreate]);

  async function continueDraft(id: Id<"customerAsks">) {
    if (opening) return;
    setOpening(id);
    try { openSaved(await actions.get(id)); }
    catch (error) { toast.error(localizeError(error, t)); }
    setOpening(undefined);
  }

  function openSaved(ask: Awaited<ReturnType<typeof actions.get>>) {
    if (ask.state === "draft") setEditor({ content: editorContent(ask.title, ask.questions ?? [], ask.neededBy), saved: { id: ask.id, revision: ask.revision! } });
  }

  if (!confirmed && !canCreate && !open.length && !answered.length && !drafts.length && !editor) return null;
  return <section ref={section} tabIndex={-1} aria-label={copy.questions} className="space-y-2 outline-none">
    {confirmed && <Notice tone="success">{copy.confirmedFix}</Notice>}
    {open.map(ask => <OpenAsk key={ask.id} ask={ask} now={now} />)}
    {answered.map((ask, at) => <AnsweredAsk key={ask.id} ask={ask} collapsed={at > 0} />)}
    {!resolved && drafts.map(ask => <Surface key={ask.id} level="list">
      <button type="button" className="flex min-h-control w-full items-center gap-2 px-3 py-1 text-left text-control focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        aria-busy={opening === ask.id || undefined} onClick={() => { void continueDraft(ask.id); }}>
        <Pencil aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{ask.title || copy.questionCount(ask.questionCount)}</span>
        <Chip>{copy.draft}</Chip>
        <span className="font-medium text-primary">{copy.continueDraft}</span>
      </button>
    </Surface>)}
    {canCreate && <Button type="button" variant="outline" className="w-full border-dashed"
      onClick={() => setEditor({ content: emptyContent() })}><Plus aria-hidden />{copy.questions}</Button>}
    {editor && <Suspense fallback={null}>
      <QuestionEditor ticketId={ticket._id} reference={formatTicketNumber(ticket.ticketNumber, ticket.projectKey)} initial={editor}
        onClose={() => setEditor(null)} returnFocus={() => section.current} />
    </Suspense>}
  </section>;
}

function OpenAsk({ ask, now }: { ask: StaffAsk; now: number }) {
  const { t } = useI18n();
  const copy = useStaffQuestionCopy();
  const actions = useStaffAskActions();
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const reminded = ask.remindedAt !== undefined && now - ask.remindedAt < ASK_LIMITS.reminderMs;

  async function run(action: () => Promise<unknown>, done?: string) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      if (done) toast.success(done);
    } catch (error) { toast.error(localizeError(error, t)); }
    setBusy(false);
  }

  return <Surface as="article" aria-label={ask.title} className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-1 py-1.5 pe-1.5">
    <p className="line-clamp-2 py-0.5 text-control font-medium">{ask.title}</p>
    {/* On a phone the labels run under the two buttons, so they stay on one line. */}
    <div className="flex gap-1 sm:row-span-2">
      <IconButton label={reminded ? copy.reminded : copy.remind} aria-disabled={reminded || busy || undefined}
        onClick={() => { if (!reminded) void run(() => actions.remind({ id: ask.id }), copy.reminderSent); }}><BellRing aria-hidden /></IconButton>
      <IconButton label={copy.withdraw} onClick={() => setConfirming(true)}><CircleSlash aria-hidden /></IconButton>
    </div>
    <div className="flex min-w-0 flex-wrap items-center gap-1 pb-0.5 max-sm:col-span-2">
      <Chip tone="amber" icon={Clock}>{copy.waiting}</Chip>
      {ask.seenAt === undefined ? <Chip icon={EyeOff}>{copy.notSeen}</Chip> : <Chip tone="emerald" icon={Eye}>{copy.seen}</Chip>}
      {ask.neededBy !== undefined && <NeededBy at={ask.neededBy} />}
      {reminded && <Chip icon={BellRing}>{copy.reminded}</Chip>}
    </div>
    <AlertDialog open={confirming} onOpenChange={setConfirming} title={copy.withdrawTitle} description={copy.withdrawBody}
      confirmLabel={copy.withdraw} onConfirm={() => { void run(() => actions.withdraw({ id: ask.id })); }} />
  </Surface>;
}

type AskContent = { questions: AskQuestion[]; answers?: AskAnswer[] };

function AnsweredAsk({ ask, collapsed }: { ask: StaffAsk; collapsed: boolean }) {
  const { t } = useI18n();
  const copy = useStaffQuestionCopy();
  const actions = useStaffAskActions();
  const [loaded, setLoaded] = useState<AskContent & { changedAt?: number }>();
  const [busy, setBusy] = useState(false);
  // Only the newest answered sets arrive with the list; an older one is read when asked for.
  const content: AskContent | undefined = ask.questions ? { questions: ask.questions, answers: ask.answers }
    : loaded && loaded.changedAt === ask.changedAt ? loaded : undefined;
  const unsure = content?.answers?.filter(answer => answer.choices?.includes(ASK_UNSURE)).length ?? 0;

  async function load() {
    if (busy) return;
    setBusy(true);
    try { keep(await actions.get(ask.id)); }
    catch (error) { toast.error(localizeError(error, t)); }
    setBusy(false);
  }
  function keep(full: Awaited<ReturnType<typeof actions.get>>) {
    setLoaded({ questions: full.questions ?? [], answers: full.answers, changedAt: full.changedAt });
  }
  async function copyJson() {
    if (!content) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify({ ask: ask.id, title: ask.title, questions: answersData(content.questions, content.answers) }, null, 2));
      toast.success(copy.copied);
    } catch { toast.error(copy.copyFailed); }
  }

  const chips = <span className="flex flex-wrap items-center gap-1">
    <Chip tone="emerald" icon={CircleCheck}>{copy.answered}</Chip>
    {ask.changedAt !== undefined && <Chip tone="amber" icon={PenLine}>{copy.changed}</Chip>}
    {unsure > 0 && <Chip tone="amber">{copy.notSure}{unsure > 1 ? ` · ${unsure}` : ""}</Chip>}
    {ask.locked && <Chip icon={Lock}>{copy.locked}</Chip>}
  </span>;
  const body = content ? <div className="space-y-2">
    <ol className="space-y-2">
      {content.questions.map((question, at) => <AnswerSummary key={question.id} number={content.questions.length > 1 ? at + 1 : undefined}
        question={question} answer={content.answers?.find(item => item.questionId === question.id)} />)}
    </ol>
    <Button type="button" size="sm" variant="ghost" className="-ms-2" onClick={copyJson}><Braces aria-hidden />{copy.copyJson}</Button>
  </div> : <Button type="button" size="sm" variant="outline" busy={busy} onClick={load}>{copy.showAnswers}</Button>;

  return <Surface as="article" aria-label={ask.title} className={collapsed ? "py-0" : "space-y-2 py-2"}>
    {collapsed ? <Disclosure title={ask.title} detail={chips}>{body}</Disclosure> : <>
      <div className="space-y-1">
        <p className="text-control font-medium [overflow-wrap:anywhere]">{ask.title}</p>
        {chips}
      </div>
      {body}
    </>}
  </Surface>;
}

/** One question with what was chosen standing out from what was not. */
function AnswerSummary({ question, answer, number }: { question: AskQuestion; answer?: AskAnswer; number?: number }) {
  const copy = useStaffQuestionCopy();
  const chosen = answer?.choices ?? [];
  const options = [
    ...question.options.map(option => ({ id: option.id, label: optionLabel(option, copy) })),
    ...(chosen.includes(ASK_UNSURE) ? [{ id: ASK_UNSURE, label: copy.notSure }] : []),
    ...(chosen.includes(ASK_OTHER) ? [{ id: ASK_OTHER, label: `${copy.other}: ${answer?.other ?? ""}` }] : []),
  ];
  const empty = question.answer === "text" ? !answer?.text : !chosen.length;
  return <li className="space-y-1 [overflow-wrap:anywhere]">
    <p className="text-xs text-muted-foreground">{number !== undefined && <span className="tabular-nums">{number}. </span>}{question.prompt}</p>
    {question.answer === "text" ? !empty && <p className="whitespace-pre-wrap rounded-lg border border-tone-emerald/40 bg-tone-emerald/10 px-2 py-1 text-control">{answer!.text}</p>
      : <ul className="flex flex-wrap gap-1">{options.map(option => {
        const on = chosen.includes(option.id);
        const unsure = option.id === ASK_UNSURE;
        return <li key={option.id} data-chosen={on || undefined} className={cn("inline-flex min-w-0 max-w-full items-center gap-1 rounded-md border px-2 py-0.5 text-control",
          !on ? "border-border/60 text-muted-foreground" : unsure ? "border-tone-amber bg-tone-amber/10 font-medium text-tone-amber" : "border-tone-emerald bg-tone-emerald/10 font-medium")}>
          {on && !unsure && <Check aria-hidden className="size-3.5 shrink-0 text-tone-emerald" />}
          <span className="min-w-0">{option.label}</span>
          {on && <span className="sr-only">({copy.chosen})</span>}
        </li>;
      })}</ul>}
    {empty && <p className="text-control italic text-muted-foreground">{copy.noAnswer}</p>}
    {answer?.note && <p className="flex items-start gap-1.5 text-control"><PenLine aria-hidden className="mt-1 size-3.5 shrink-0 text-muted-foreground" /><span className="min-w-0 whitespace-pre-wrap">{answer.note}</span></p>}
  </li>;
}
