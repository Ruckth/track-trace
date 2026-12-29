import { BellRing, Check, ChevronRight, CircleSlash, Copy, Eye, EyeOff, FileCode2, Lock, PenLine, Pencil, Plus, ThumbsUp } from "lucide-react";
import { Component, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { Button, IconButton } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Disclosure } from "@/components/ui/disclosure";
import { useUndoableChange } from "@/features/tickets/last-change-line";
import { localizeError, useI18n } from "@/lib/i18n";
import type { Ticket } from "@/lib/types";
import { cn } from "@/lib/utils";
import { ticketHistoryCopy } from "@/lib/ticket-history-copy";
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
class Quiet extends Component<{ fallback: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

const Facts = ({ children }: { children: ReactNode }) => <div className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-1">{children}</div>;

/**
 * Customer questions in the staff Ticket detail. A new set starts at the end of the
 * Ticket's facts; what was asked and answered follows the Ticket's own words.
 */
export function StaffAsks({ ticket, facts, lastChange, children }: {
  ticket: Ticket; facts: ReactNode;
  /** Ends the facts: it comes and goes, and the rest stays where it is. */
  lastChange?: ReactNode;
  children: ReactNode;
}) {
  const plain = <><Facts>{facts}{lastChange}</Facts>{children}</>;
  if (!ticket.hasCustomerOwner || ticket.lifecycle !== "active") return plain;
  return <Quiet key={ticket._id} fallback={plain}><AskBlock ticket={ticket} facts={facts} lastChange={lastChange}>{children}</AskBlock></Quiet>;
}

function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

function AskBlock({ ticket, facts, lastChange, children }: { ticket: Ticket; facts: ReactNode; lastChange?: ReactNode; children: ReactNode }) {
  const { t } = useI18n();
  const copy = useStaffQuestionCopy();
  const asks = useStaffAskList(ticket._id);
  const actions = useStaffAskActions();
  const now = useNow();
  const [editor, setEditor] = useState<EditorDraft | null>(null);
  const [opening, setOpening] = useState<string>();
  const section = useRef<HTMLElement>(null);
  const create = useRef<HTMLButtonElement>(null);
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

  /** The question that had the focus is gone; what is left of the list, or the way to ask again, has it now. */
  function leaveAsk() {
    requestAnimationFrame(() => {
      if (document.activeElement === document.body) (section.current ?? create.current)?.focus({ preventScroll: true });
    });
  }

  const shownDrafts = resolved ? [] : drafts;
  return <>
    <Facts>{facts}{canCreate && <Button type="button" size="sm" variant="text" ref={create}
      onClick={() => setEditor({ content: emptyContent() })}><Plus aria-hidden />{copy.questions}</Button>}{lastChange}</Facts>
    {children}
    {(confirmed || open.length > 0 || answered.length > 0 || shownDrafts.length > 0) && <section ref={section} tabIndex={-1} aria-label={copy.questions} className="space-y-2 outline-none">
      {confirmed && <p role="status" className="flex items-center gap-1.5 text-control font-medium text-tone-emerald"><ThumbsUp aria-hidden className="size-4 shrink-0" />{copy.confirmedFix}</p>}
      {open.map(ask => <OpenAsk key={ask.id} ask={ask} ticket={ticket} now={now} onWithdrawn={leaveAsk} />)}
      {shownDrafts.map(ask => ask.pageId ? <div key={ask.id} className={cn(askLine, "flex min-h-control items-center gap-2 border-dashed text-control")}>
        <FileCode2 aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <p className="min-w-0 flex-1"><span className="line-clamp-1">{ask.title}</span><span className="block text-xs text-muted-foreground">{copy.withPage(ask.questionCount)}</span></p>
      </div> : <button key={ask.id} type="button" className={cn(askLine, "flex min-h-control w-full items-center gap-2 border-dashed text-left text-control hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring")}
        aria-busy={opening === ask.id || undefined} onClick={() => { void continueDraft(ask.id); }}>
        <Pencil aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{ask.title || copy.questionCount(ask.questionCount)}</span>
        <Chip>{copy.draft}</Chip>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </button>)}
      {/* The step that asked shows its answer in full, so here it takes one line. */}
      {answered.map((ask, at) => <AnsweredAsk key={ask.id} ask={ask} collapsed={at > 0 || Boolean(ask.fromStep)} />)}
    </section>}
    {editor && <Suspense fallback={null}>
      <QuestionEditor ticketId={ticket._id} reference={formatTicketNumber(ticket.ticketNumber, ticket.projectKey)} initial={editor}
        onClose={() => setEditor(null)} returnFocus={() => section.current ?? create.current} />
    </Suspense>}
  </>;
}

/** A question set hangs on a colored line: amber while it waits, green once it is answered. */
const askLine = "min-w-0 rounded-r-md border-l-2 ps-2.5";
const askAction = "px-1.5 text-muted-foreground aria-disabled:opacity-60";

function OpenAsk({ ask, ticket, now, onWithdrawn }: { ask: StaffAsk; ticket: Ticket; now: number; onWithdrawn: () => void }) {
  const { t } = useI18n();
  const copy = useStaffQuestionCopy();
  const actions = useStaffAskActions();
  const change = useUndoableChange(ticket);
  const [busy, setBusy] = useState(false);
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

  return <article aria-label={ask.title} className={cn(askLine, "flex flex-wrap items-center gap-x-2 gap-y-1 border-tone-amber")}>
    {/* On a phone the question has the line; what is known and what can be done share the next. */}
    <p className="line-clamp-2 min-w-0 text-control font-medium max-sm:basis-full"><span className="sr-only">{copy.waiting}</span> {ask.title}
      {ask.questionCount > 1 && <span className="whitespace-nowrap font-normal text-muted-foreground"> · {copy.questionCount(ask.questionCount)}</span>}</p>
    {ask.seenAt === undefined ? <Chip icon={EyeOff}>{copy.notSeen}</Chip> : <Chip tone="emerald" icon={Eye}>{copy.seen}</Chip>}
    {ask.neededBy !== undefined && <NeededBy at={ask.neededBy} />}
    <span className="flex flex-wrap items-center sm:ms-auto">
      <Button type="button" size="sm" variant="ghost" className={askAction} aria-disabled={reminded || busy || undefined}
        onClick={() => { if (!reminded) void run(() => actions.remind({ id: ask.id }), copy.reminderSent); }}><BellRing aria-hidden />{reminded ? copy.reminded : copy.remind}</Button>
      <Button type="button" size="sm" variant="ghost" className={askAction} aria-disabled={busy || undefined} onClick={() => { void run(async () => {
        await change("withdrawn", () => actions.withdraw({ id: ask.id }), ({ version, withdrawnAt }) => actions.undoWithdraw({ id: ask.id, expectedVersion: version, withdrawnAt }));
        onWithdrawn();
      }); }}><CircleSlash aria-hidden />{copy.withdraw}</Button>
    </span>
  </article>;
}

type AskContent = { questions: AskQuestion[]; answers?: AskAnswer[]; by?: string; lineName?: string; lineTeam?: boolean };

function AnsweredAsk({ ask, collapsed }: { ask: StaffAsk; collapsed: boolean }) {
  const { t, language } = useI18n();
  const copy = useStaffQuestionCopy();
  const actions = useStaffAskActions();
  const [loaded, setLoaded] = useState<AskContent & { changedAt?: number }>();
  const [busy, setBusy] = useState(false);
  // Only the newest answered sets arrive with the list; an older one is read when asked for.
  const content: AskContent | undefined = ask.questions ? { questions: ask.questions, answers: ask.answers, by: ask.by, lineName: ask.lineName, lineTeam: ask.lineTeam }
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
    setLoaded({ questions: full.questions ?? [], answers: full.answers, by: full.by, lineName: full.lineName, lineTeam: full.lineTeam, changedAt: full.changedAt });
  }
  async function copyJson() {
    if (!content) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify({ ask: ask.id, title: ask.title, questions: answersData(content.questions, content.answers) }, null, 2));
      toast.success(copy.copied);
    } catch { toast.error(copy.copyFailed); }
  }

  const name = <><span className="sr-only">{copy.answered}</span> {ask.title}</>;
  const line = content?.lineName;
  const who = line === undefined ? content?.by : ["LINE", line, content?.lineTeam && ticketHistoryCopy[language].team].filter(Boolean).join(" · ");
  const chips = (ask.changedAt !== undefined || unsure > 0 || ask.locked || who) && <span className="flex flex-wrap items-center gap-1">
    {who && <span className="text-xs font-normal text-muted-foreground [overflow-wrap:anywhere]">{who}</span>}
    {ask.changedAt !== undefined && <Chip tone="amber" icon={PenLine}>{copy.changed}</Chip>}
    {unsure > 0 && <Chip tone="amber">{copy.notSure}{unsure > 1 ? ` · ${unsure}` : ""}</Chip>}
    {ask.locked && <Chip icon={Lock}>{copy.locked}</Chip>}
  </span>;
  const copyButton = content && <IconButton size="sm" className="text-muted-foreground" label={copy.copyJson} onClick={copyJson}><Copy aria-hidden /></IconButton>;
  const body = content ? <ol className="space-y-1.5">
    {content.questions.map((question, at) => <AnswerSummary key={question.id} number={content.questions.length > 1 ? at + 1 : undefined}
      question={question} answer={content.answers?.find(item => item.questionId === question.id)} />)}
  </ol> : <Button type="button" size="sm" variant="outline" busy={busy} onClick={load}>{copy.showAnswers}</Button>;

  return <article aria-label={ask.title} className={cn(askLine, "border-tone-emerald")}>
    {collapsed ? <Disclosure title={name} detail={chips}>{body}{copyButton}</Disclosure> : <>
      <div className="flex min-w-0 items-center gap-1">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
          <p className="min-w-0 text-control font-medium [overflow-wrap:anywhere]">{name}</p>
          {chips}
        </div>
        {copyButton}
      </div>
      {body}
    </>}
  </article>;
}

/** One question with its answer right behind it, so a set reads in as many lines as it has questions. */
function AnswerSummary({ question, answer, number }: { question: AskQuestion; answer?: AskAnswer; number?: number }) {
  const copy = useStaffQuestionCopy();
  const chosen = (answer?.choices ?? []).map(id => {
    const option = question.options.find(item => item.id === id);
    return { id, label: id === ASK_UNSURE ? copy.notSure : id === ASK_OTHER ? `${copy.other}: ${answer?.other ?? ""}` : option ? optionLabel(option, copy) : id };
  });
  const empty = question.answer === "text" ? !answer?.text : !chosen.length;
  return <li className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-control [overflow-wrap:anywhere]">
    <span className="min-w-0 text-muted-foreground">{number !== undefined && <span className="tabular-nums">{number}. </span>}{question.prompt}</span>
    {question.answer === "text" ? !empty && <span data-chosen className="min-w-0 whitespace-pre-wrap font-medium">{answer!.text}</span>
      : chosen.map(option => <Chip key={option.id} data-chosen tone={option.id === ASK_UNSURE ? "amber" : "emerald"} icon={option.id === ASK_UNSURE ? undefined : Check}
        className="text-control">{option.label}</Chip>)}
    {empty && <span className="italic text-muted-foreground">{copy.noAnswer}</span>}
    {answer?.note && <span className="inline-flex min-w-0 items-baseline gap-1"><PenLine aria-hidden className="size-3.5 shrink-0 self-center text-muted-foreground" /><span className="min-w-0 whitespace-pre-wrap">{answer.note}</span></span>}
  </li>;
}
