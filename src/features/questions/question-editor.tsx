import { ArrowUp, CalendarClock, Check, CircleAlert, Eye, Plus, Redo2, Trash2, Undo2 } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import type { Id } from "@convex/_generated/dataModel";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button, IconButton } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Notice } from "@/components/ui/notice";
import { Select } from "@/components/ui/select";
import { Spinner } from "@/components/ui/spinner";
import { Textarea } from "@/components/ui/textarea";
import { localizeError, useI18n } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { errorCode } from "../../../shared/errors";
import {
  ASK_LIMITS, parseAskFile, questionProblems, type AskAnswer, type AskFileProblem, type AskProblem,
} from "../../../shared/customer-asks";
import { useStaffAskActions } from "./adapters/staff-asks";
import { answerIcons, QuestionForm } from "./question-editor-form";
import { editorContent, endOfDay, isBlank, neededByChoice, neededByDays, type EditorContent } from "./question-editor-model";
import { QuestionDraftStore } from "./question-editor-store";
import { QuestionView } from "./question-view";
import { neededByLabel } from "./needed-by";
import { useStaffQuestionCopy, type StaffQuestionCopy } from "./staff-question-copy";

export type EditorDraft = { content: EditorContent; saved?: { id: Id<"customerAsks">; revision: number } };

const CLOSE_WAIT_MS = 4000;

function problemText(copy: StaffQuestionCopy, problem: AskProblem) {
  const question = problem.question + 1;
  if (problem.field === "prompt") return copy.problemPrompt(question);
  if (problem.field === "options") return copy.problemOptions(question);
  if (problem.field === "label") return copy.problemLabel(question, problem.option! + 1);
  return copy.problemCode(question);
}

export function QuestionEditor({ ticketId, reference, initial, onClose, returnFocus }: {
  ticketId: Id<"tickets">; reference: string; initial: EditorDraft; onClose: () => void; returnFocus?: () => HTMLElement | null;
}) {
  const { t, language } = useI18n();
  const copy = useStaffQuestionCopy();
  const actions = useStaffAskActions();
  const [store] = useState(() => new QuestionDraftStore<Id<"customerAsks">>({
    content: initial.content, saved: initial.saved,
    save: args => actions.saveDraft({ ticketId, ...args }),
  }));
  const { content, saved, status, error, canUndo, canRedo } = useSyncExternalStore(store.subscribe, store.getSnapshot);
  const { questions } = content;
  const [selected, setSelected] = useState(0);
  const index = Math.min(selected, questions.length - 1);
  const question = questions[index];
  // What is still empty shows its field's name, so the preview never has blank rows.
  const shown = { ...question, prompt: question.prompt || copy.promptPlaceholder,
    options: question.options.map((option, at) => option.label ? option : { ...option, label: copy.optionN(at + 1) }) };
  const [preview, setPreview] = useState(false);
  const [answers, setAnswers] = useState<Record<string, AskAnswer>>({});
  const [json, setJson] = useState<{ text: string; problems?: AskFileProblem[] } | null>(null);
  const [tried, setTried] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState("");
  const [closing, setClosing] = useState(false);
  const [closeBlocked, setCloseBlocked] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [now] = useState(() => Date.now());
  const root = useRef<HTMLDivElement>(null);
  const wanted = useRef<string | null>(null);
  const problem = tried ? questionProblems(questions)[0] : undefined;

  const find = (field: string) => root.current?.querySelector<HTMLElement>(`[data-field="${field}"]`);
  const focusField = (field: string) => {
    const element = find(field);
    if (element) element.focus();
    else wanted.current = field;
  };
  useEffect(() => {
    const element = wanted.current ? find(wanted.current) : null;
    if (!element) return;
    wanted.current = null;
    element.focus();
  });
  // Whatever closes the editor, the last words are saved.
  useEffect(() => () => { void store.flush(); }, [store]);
  const unsaved = status === "dirty" || status === "saving" || status === "error" || status === "conflict";
  useEffect(() => {
    if (!unsaved) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [unsaved]);

  async function close() {
    if (sending || closing) return;
    setClosing(true);
    const done = await Promise.race([store.flush(), new Promise<boolean>(resolve => setTimeout(resolve, CLOSE_WAIT_MS, false))]);
    setClosing(false);
    if (done) onClose();
    else setCloseBlocked(true);
  }

  async function send() {
    if (sending) return;
    setSendError("");
    const first = questionProblems(questions)[0];
    if (first) {
      const target = questions[first.question];
      const option = first.option === undefined ? undefined : target.options[first.option];
      setTried(true);
      setSelected(first.question);
      setJson(null);
      setPreview(false);
      focusField(`${target.id}.${first.field === "prompt" ? "prompt" : first.field === "options" ? "options"
        : first.field === "label" ? `label.${option!.id}` : option ? `example.${option.id}` : "case"}`);
      return;
    }
    if (content.neededBy !== undefined && content.neededBy < Date.now()) {
      setSendError(copy.pastDate);
      focusField("neededBy");
      return;
    }
    setSending(true);
    // The save before sending reports its own failure.
    const draft = await store.flush() ? store.getSnapshot().saved : undefined;
    if (draft) await deliver(draft);
    setSending(false);
  }

  async function deliver(draft: { id: Id<"customerAsks">; revision: number }) {
    try {
      await actions.send({ id: draft.id, expectedRevision: draft.revision });
      await store.stop();
      toast.success(copy.sent);
      onClose();
    } catch (failure) { refused(failure); }
  }

  function refused(failure: unknown) {
    const code = errorCode(failure);
    if (code === "ASK_CONFLICT" || code === "ASK_UNAVAILABLE") store.markConflict();
    else setSendError(localizeError(failure, t));
  }

  async function loadSaved() {
    if (!saved) return;
    try { await show(await actions.get(saved.id)); }
    catch (failure) { setSendError(localizeError(failure, t)); }
  }

  async function show(ask: Awaited<ReturnType<typeof actions.get>>) {
    if (ask.state !== "draft") { toast.info(copy.alreadySent); await store.stop(); onClose(); return; }
    store.load(editorContent(ask.title, ask.questions ?? [], ask.neededBy), { id: ask.id, revision: ask.revision! });
    setSelected(0);
    setJson(null);
    setCloseBlocked(false);
  }

  async function remove() {
    await store.stop();
    const draft = store.getSnapshot().saved;
    if (!draft) { onClose(); return; }
    try {
      await actions.deleteDraft({ id: draft.id });
      onClose();
    } catch (failure) {
      store.resume();
      setSendError(localizeError(failure, t));
    }
  }

  /** Takes one step back or forward, and shows the question it changed. */
  function step(way: "undo" | "redo") {
    const before = content.questions;
    store[way]();
    const after = store.getSnapshot().content.questions;
    const changed = after.findIndex((item, at) => item !== before[at]);
    if (changed >= 0) setSelected(changed);
    else if (after.length < before.length) setSelected(after.length - 1);
    setSendError("");
  }

  function openJson() {
    setJson({ text: isBlank(content) ? "" : JSON.stringify({ ...(content.title.trim() ? { title: content.title.trim() } : {}),
      questions: questions.map(item => item.answer === "text" ? { ...item, options: undefined } : item) }, null, 2) });
    focusField("json");
  }
  function applyJson() {
    if (!json) return;
    const parsed = parseAskFile(json.text);
    if (!parsed.ok) { setJson({ ...json, problems: parsed.problems }); focusField("json"); return; }
    store.dispatch({ type: "replace", content: editorContent(parsed.title ?? "", parsed.questions, content.neededBy) });
    setJson(null);
    setSelected(0);
    setAnswers({});
    focusField("strip");
  }

  const choice = neededByChoice(content.neededBy, now);
  const dayNames = { "0": copy.today, "1": copy.tomorrow, "3": copy.threeDays, "7": copy.oneWeek };

  return <Dialog open onOpenChange={next => { if (!next) void close(); }} title={copy.editorTitle(reference)} placement="fullscreen" workspace mobileWorkspace wide
    returnFocus={returnFocus}
    initialFocus={() => find(initial.saved ? "strip" : `${questions[0].id}.prompt`) ?? null}>
    <div ref={root} className="flex min-h-0 flex-1 flex-col gap-2">
      <div className={cn("flex items-center gap-2", json && "hidden")}>
        <Input aria-label={copy.titleLabel} placeholder={copy.titlePlaceholder} maxLength={ASK_LIMITS.title} className="min-w-0 flex-1"
          value={content.title} onChange={event => store.dispatch({ type: "title", title: event.target.value })} />
        <span role="status" className={cn("flex shrink-0 items-center gap-1 text-xs", status === "error" || status === "conflict" ? "text-destructive" : "text-muted-foreground")}>
          {status === "saving" || status === "dirty" ? <><Spinner aria-hidden /><span className="max-sm:sr-only">{copy.saving}</span></>
            : status === "saved" ? <><Check aria-hidden className="size-3.5 text-tone-emerald" /><span className="max-sm:sr-only">{copy.saved}</span></>
              : status === "error" || status === "conflict" ? <><CircleAlert aria-hidden className="size-3.5" />{copy.notSaved}</> : null}
        </span>
        <div className="flex shrink-0">
          <IconButton label={copy.undo} aria-disabled={!canUndo} onClick={() => step("undo")}><Undo2 aria-hidden /></IconButton>
          <IconButton label={copy.redo} aria-disabled={!canRedo} onClick={() => step("redo")}><Redo2 aria-hidden /></IconButton>
        </div>
        <IconButton className={cn("shrink-0 lg:hidden", preview && "chosen-line text-primary")} label={copy.preview} aria-pressed={preview}
          onClick={() => setPreview(!preview)}><Eye aria-hidden /></IconButton>
      </div>

      {status === "conflict" && <Notice tone="warning" action={<>
        <Button type="button" size="sm" variant="outline" onClick={loadSaved}>{copy.loadSaved}</Button>
        <Button type="button" size="sm" variant="outline" onClick={() => { setCloseBlocked(false); void store.saveAsNew(); }}>{copy.saveAsNew}</Button>
      </>}>{copy.conflict}</Notice>}
      {status === "error" && <Notice action={<Button type="button" size="sm" variant="outline" onClick={() => { void store.flush(); }}>{copy.retry}</Button>}>
        {localizeError(error, t)}
      </Notice>}
      {closeBlocked && <Notice tone="warning" action={<Button type="button" size="sm" variant="outline" onClick={onClose}>{copy.closeAnyway}</Button>}>{copy.unsavedClose}</Notice>}

      {json ? <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto p-0.5">
        <Textarea data-field="json" aria-label={copy.jsonLabel} spellCheck={false} className="min-h-64 flex-1 resize-none font-mono text-xs"
          placeholder={'{ "questions": [ { "prompt": "…", "answer": "one", "options": [ { "label": "…" }, { "label": "…" } ] } ] }'}
          aria-invalid={json.problems ? true : undefined} value={json.text} onChange={event => setJson({ text: event.target.value })} />
        {json.problems && <Notice className="shrink-0"><ul>
          {json.problems.slice(0, 5).map((item, at) => <li key={at}>{copy.fileProblem(item, item.message)}</li>)}
        </ul></Notice>}
        <div className="flex shrink-0 justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => setJson(null)}>{copy.back}</Button>
          <Button type="button" disabled={!json.text.trim()} onClick={applyJson}>{copy.apply}</Button>
        </div>
      </div> : <>
        <div className="flex shrink-0 items-center gap-1">
        <div role="group" aria-label={copy.strip} className="flex min-w-0 gap-1 overflow-x-auto p-0.5">
          {questions.map((item, at) => {
            const Icon = answerIcons[item.answer];
            return <Button key={item.id} type="button" variant="outline" data-field={at === index ? "strip" : undefined} aria-pressed={at === index}
              className={cn("shrink-0 justify-start px-2.5", at === index && "chosen-line border-primary text-primary")}
              onClick={() => setSelected(at)}>
              <span className="sr-only">{copy.questionN(at + 1)}{item.prompt.trim() && ": "}</span>
              <span aria-hidden className="tabular-nums">{at + 1}</span><Icon aria-hidden />
              {item.prompt.trim() && <span className="max-w-28 truncate text-xs font-normal">{item.prompt}</span>}
            </Button>;
          })}
        </div>
          {questions.length < ASK_LIMITS.questions && <IconButton className="shrink-0 border border-dashed" label={copy.addQuestion}
            onClick={() => {
              store.dispatch({ type: "add" });
              setSelected(questions.length);
              setPreview(false);
              focusField(`${store.getSnapshot().content.questions.at(-1)!.id}.prompt`);
            }}><Plus aria-hidden /></IconButton>}
        </div>
        <div className="min-h-0 flex-1 lg:grid lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:gap-4">
          <div className={cn("h-full min-h-0 overflow-y-auto p-0.5", preview && "hidden lg:block")}>
            <QuestionForm key={question.id} question={question} index={index} count={questions.length} problem={problem}
              dispatch={store.dispatch} onSelect={setSelected} focusField={focusField} />
          </div>
          <section aria-label={copy.preview} className={cn("customer-look max-h-full min-h-0 self-start overflow-y-auto rounded-xl border bg-background p-3 text-foreground", !preview && "hidden lg:block")}>
            <p aria-hidden className="mb-2 flex items-center gap-1.5 text-xs text-muted-foreground max-lg:hidden"><Eye className="size-3.5" />{copy.preview}</p>
            <QuestionView key={question.id} question={shown} answer={answers[question.id]}
              onChange={answer => setAnswers(previous => ({ ...previous, [question.id]: answer }))} />
          </section>
        </div>
        <div className="shrink-0 space-y-2 border-t pt-2">
          {(problem || sendError) && <Notice>{problem ? problemText(copy, problem) : sendError}</Notice>}
          <div className="flex items-center gap-1">
            <IconButton label={copy.deleteDraft} onClick={() => { if (!saved && isBlank(content)) onClose(); else setDeleting(true); }}><Trash2 aria-hidden /></IconButton>
            <Button type="button" variant="ghost" className="px-2 text-muted-foreground" aria-label={copy.json} hint={copy.json} onClick={openJson}>JSON</Button>
            <div className="ms-auto flex min-w-0 items-center gap-1.5">
              <CalendarClock aria-hidden className="size-4 shrink-0 text-muted-foreground max-[359px]:hidden" />
              <Select data-field="neededBy" aria-label={copy.neededBy} className="w-32" value={choice}
                onChange={event => {
                  const value = event.target.value;
                  if (value === "other") return;
                  setSendError("");
                  store.dispatch({ type: "neededBy", neededBy: value === "" ? undefined : endOfDay(Number(value), Date.now()) });
                }}>
                <option value="">{copy.noDate}</option>
                {neededByDays.map(days => <option key={days} value={days}>{dayNames[`${days}`]}</option>)}
                {choice === "other" && <option value="other">{neededByLabel(content.neededBy!, language, copy).text}</option>}
              </Select>
            </div>
            <Button type="button" className="shrink-0" busy={sending} onClick={send}><ArrowUp aria-hidden />{copy.send}</Button>
          </div>
        </div>
      </>}
    </div>
    <AlertDialog open={deleting} onOpenChange={setDeleting} title={copy.deleteTitle} description={copy.deleteBody}
      confirmLabel={copy.deleteDraft} onConfirm={() => { void remove(); }} />
  </Dialog>;
}
