import { Undo2 } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { ConvexError } from "convex/values";
import { toast } from "sonner";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Disclosure } from "@/components/ui/disclosure";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { Select } from "@/components/ui/select";
import { Section } from "@/components/ui/section";
import { Textarea } from "@/components/ui/textarea";
import { currentNotices } from "@/features/tickets/operation-notices";
import { HeldAction, useSecondsLeft } from "@/lib/held-action";
import { useI18n } from "@/lib/i18n";
import type { ProjectSummary } from "@/lib/types";
import {
  useLineAiReplies, useLineAiReviewActions, useLineAiReviews, useLineAiSettings, useLineAiSetupActions, type LineAiDraft,
} from "./adapters/convex";
import { useLineCopy, type LineCopy } from "./line-copy";

export const providerNames = {
  gemini: "Google Gemini", openrouter: "OpenRouter", claude: "Anthropic Claude", openai: "OpenAI",
} as const;
type Provider = keyof typeof providerNames;

function useLineAiTask() {
  const copy = useLineCopy();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** Returns what went wrong, for a caller whose screen may have closed. */
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await task(); }
    catch (failure) {
      const code = failure instanceof ConvexError ? failure.data?.code : undefined;
      const text = copy.assistantErrors[code] ?? copy.assistantFailed;
      setError(text);
      return text;
    } finally { setBusy(false); }
  }
  return { busy, error, run };
}

type Settings = NonNullable<ReturnType<typeof useLineAiSettings>>;

/** The approved models that may answer, with what 1,000 messages cost in the last trial, where a sure choice is asked twice (docs/line-bots.md). */
const answeringModels = { luna: { name: "Luna", cost: "$0.27" }, haiku: { name: "Haiku", cost: "$0.50" } };

export function LineAiSetup({ projectId, settings, owner }: {
  projectId: ProjectSummary["_id"]; settings: Settings; owner: boolean;
}) {
  const copy = useLineCopy();
  const { testAndSave, disable, setPaused, setChoiceModel } = useLineAiSetupActions();
  const connection = settings.connection;
  const [provider, setProvider] = useState<Provider>(settings.connection?.provider ?? "gemini");
  const { busy, error, run } = useLineAiTask();
  /** The connection the question is about. A key saved since is not the one to delete. */
  const [disconnecting, setDisconnecting] = useState<number>();
  const setPause = (paused: boolean) => {
    if (connection) void run(async () => { await setPaused({ projectId, paused, expectedRevision: connection.revision }); });
  };
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const apiKey = String(new FormData(form).get("key")).trim();
    void run(async () => {
      await testAndSave({ projectId, provider, apiKey });
      form.reset();
      toast.success(copy.providerSaved);
    });
  }

  return <Section as="section" className="grid gap-3">
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="font-semibold">{copy.connection}</h3>
      <Chip>{copy.connectionStates[connection?.enabled ? "active" : connection?.keyHint ? "paused" : "none"]}</Chip>
    </div>
    <p className="text-sm text-muted-foreground">{copy.connectionWhat}</p>
    {connection?.keyHint && <p className="text-sm">
      {providerNames[connection.provider]} · {connection.model} · ••••{connection.keyHint}
    </p>}
    {settings.answersError && <p className="text-sm text-muted-foreground">{copy.answerFailed(settings.answersError)}</p>}
    {connection?.keyHint && connection.choiceModel && <Field label={copy.answeringModel}>
      <Select value={connection.choiceModel} disabled={!owner || busy} onChange={event => {
        const model = event.target.value as keyof typeof answeringModels;
        void run(async () => { await setChoiceModel({ projectId, model }); toast.success(copy.modelSaved); });
      }}>
        {Object.entries(answeringModels).map(([value, { name, cost }]) => <option key={value} value={value}>{name} · {copy.modelCost(cost)}</option>)}
      </Select>
    </Field>}
    {owner && <form className="grid gap-3" onSubmit={submit}>
      <Field label={copy.provider}>
        <Select value={provider}
          onChange={event => setProvider(event.target.value as Provider)} disabled={busy}>
          {Object.entries(providerNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </Select>
      </Field>
      <p className="text-sm text-muted-foreground">{copy.model(settings.models[provider])}</p>
      <Field label={copy.apiKey}>
        <Input name="key" type="password" autoComplete="off" required disabled={busy} maxLength={512} />
      </Field>
      {provider === "gemini" && <p className="text-sm text-muted-foreground">{copy.geminiPaid}</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>{busy ? copy.checking : copy.testAndSave}</Button>
        {connection?.keyHint && <Button type="button" variant="outline" disabled={busy} onClick={() => setPause(connection.enabled)}>{connection.enabled ? copy.pauseAssistant : copy.resumeAssistant}</Button>}
        {connection?.keyHint && <Button type="button" variant="ghost" className="text-muted-foreground" disabled={busy}
          onClick={() => setDisconnecting(connection.revision)}>{copy.disconnectProvider}</Button>}
      </div>
    </form>}
    {error && <Notice>{error}</Notice>}
    {connection && <AlertDialog open={disconnecting !== undefined} onOpenChange={open => { if (!open) setDisconnecting(undefined); }} title={copy.disconnectTitle(providerNames[connection.provider])}
      description={`${copy.disconnectBody}${connection.enabled ? ` ${copy.disconnectPause}` : ""}`}
      confirmLabel={copy.disconnect} onConfirm={() => void run(async () => { await disable({ projectId, expectedRevision: disconnecting }); })}
      alternative={connection.enabled ? { label: copy.pauseAssistant, onSelect: () => setPause(true) } : undefined} />}
  </Section>;
}

type Mode = "create" | "close" | "clarify";
/** Dismissing erases the message, so it stays a little longer than a reply. */
const DISMISS_MS = 10_000;

/** By suggestion, so one that waits can still be undone after a look at another screen. */
const decisions = new Map<string, HeldAction>();
function decisionOn(draftId: string) {
  const held = decisions.get(draftId) ?? new HeldAction();
  decisions.set(draftId, held);
  return held;
}

/** What closing ends, for the person who approves it. */
const stillOpen = (copy: LineCopy, { unanswered, stepsLeft }: NonNullable<LineAiDraft["target"]>) =>
  [unanswered && copy.withdraws(unanswered), stepsLeft && copy.stepsLeft(stepsLeft)].filter(Boolean);

/** What the AI read the message as. Where it was not sure, it does not read as if it were. */
function readingLine(copy: LineCopy, { intent, ref, sure, other }: NonNullable<LineAiDraft["understood"]>) {
  const read = (one: { intent: typeof intent; ref?: string }) => `${copy.readings[one.intent]}${one.ref ? ` (${one.ref})` : ""}`;
  if (sure !== false) return `${copy.readAs(copy.readings[intent])}${ref ? ` · ${ref}` : ""}`;
  const differ = other && (other.intent !== intent || other.ref !== ref);
  return copy.notSure(differ ? [read({ intent, ref }), read(other)] : undefined);
}

/** The reply as LINE shows it: the server puts the Ticket number in, or adds it at the end. */
function shownReply(reply: string, number?: string) {
  if (!number) return reply;
  return reply.includes("{ticket}") ? reply.replace(/\{ticket\}/g, number) : `${reply}\n${number}`;
}

function Suggestion({ draft, projectKey, nextFocus }: { draft: LineAiDraft; projectKey: string; nextFocus: () => HTMLElement | null }) {
  const copy = useLineCopy();
  const { formatDate } = useI18n();
  const { approve, dismiss } = useLineAiReviewActions();
  const { error, run } = useLineAiTask();
  const allowed = { create: draft.canCreate, close: !!draft.target, clarify: true };
  const suggested = draft.target ? "close" : draft.canCreate && draft.suggestion.intent === "create" ? "create" : "clarify";
  const [picked, setPicked] = useState<Mode>();
  const mode = picked && allowed[picked] ? picked : suggested;
  const [title, setTitle] = useState(draft.suggestion.title ?? "");
  const [description, setDescription] = useState(draft.suggestion.description ?? draft.text);
  const [replies, setReplies] = useState<Partial<Record<Mode, string>>>({});
  const reply = replies[mode] ?? (mode === "clarify" ? draft.suggestion.reply ?? draft.replies.clarify : draft.replies[mode]);
  const ready = Boolean(reply.trim() && (mode !== "create" || (title.trim() && description.trim())));
  const [editing, setEditing] = useState(!ready);

  const [held] = useState(() => decisionOn(draft._id));
  const until = useSyncExternalStore(held.subscribe, held.getUntil);
  const waiting = useSyncExternalStore(held.subscribe, held.isActive);
  const doing = useSyncExternalStore(held.subscribe, held.getName) as Mode | "dismiss" | undefined ?? "create";
  const root = useRef<HTMLDivElement>(null);
  const primary = useRef<HTMLButtonElement>(null);
  const undo = useRef<HTMLButtonElement>(null);
  // The buttons take each other's place: Undo while it waits, the main one when it is back.
  const wasWaiting = useRef(waiting);
  useEffect(() => {
    if (wasWaiting.current === waiting) return;
    wasWaiting.current = waiting;
    if (document.activeElement === document.body || root.current?.contains(document.activeElement)) (waiting ? undo : primary).current?.focus();
  }, [waiting]);

  const settle = (work: () => Promise<string | undefined>) => {
    const live = currentNotices();
    return async () => {
      const failure = await run(async () => {
        const done = await work();
        if (done && live()) toast.success(done);
        if (root.current?.contains(document.activeElement)) nextFocus()?.focus();
      });
      if (failure && !root.current && live()) toast.error(`${draft.chatName} · ${failure}`);
      return !failure;
    };
  };
  function send(event: FormEvent) {
    event.preventDefault();
    // The Ticket as the approver sees it now, not as it is when the wait ends.
    const { target } = draft;
    if (waiting || !ready || (mode === "close" && !target)) return;
    setEditing(false);
    held.start(settle(async () => {
      const receipt = await approve({
        draftId: draft._id,
        decision: mode === "create" ? { type: "create", title, description, reply }
          : mode === "close" && target ? { type: "close", ticketVersion: target.version, seen: target.open, reply }
            : { type: "clarify", reply },
      });
      return mode === "clarify" ? copy.replyQueued : (mode === "create" ? copy.createdNow : copy.closedNow)(receipt.number ?? "");
    }), { name: mode });
  }
  function dismissSoon() {
    setEditing(false);
    held.start(settle(async () => { await dismiss({ draftId: draft._id }); return undefined; }), { wait: DISMISS_MS, mustRun: false, name: "dismiss" });
  }

  const name = title.trim() || copy.untitled;
  const ends = mode === "close" && draft.target ? stillOpen(copy, draft.target) : [];
  return <div ref={root} className="grid gap-3 border-t pt-3">
    {waiting ? <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      <span role="status" className="sr-only">{doing === "dismiss" ? copy.dismissed(name) : copy.heldSpoken(copy.send[doing])}</span>
      <span aria-hidden className="min-w-0 tabular-nums [overflow-wrap:anywhere]">
        {doing === "dismiss" ? copy.dismissed(name) : until === undefined ? copy.sending : <Countdown until={until} text={copy.held[doing]} />}
      </span>
      <Button ref={undo} type="button" size="sm" variant="text" busy={until === undefined} onClick={held.stop}><Undo2 aria-hidden />{copy.undo}</Button>
      {doing !== "dismiss" && until !== undefined && <Button type="button" size="sm" variant="ghost" onClick={() => void held.now()}>{copy.sendNow}</Button>}
    </div> : <form className="grid gap-3" onSubmit={send}>
      <p className="text-xs text-muted-foreground">{draft.chatName} · {formatDate(draft.createdAt)}</p>
      <p className="whitespace-pre-wrap break-words border-s-2 border-input ps-3 text-sm">{draft.text}</p>
      {draft.understood && <p className="text-sm text-muted-foreground">{readingLine(copy, draft.understood)}</p>}
      {draft.warning && <p className="text-sm text-muted-foreground">
        {copy.warned(copy.scanWarnings[draft.warning] ?? copy.scanFailed)}
      </p>}
      {editing ? <>
        <Field label={copy.action}>
          <Select value={mode} onChange={event => setPicked(event.target.value as Mode)}>
            {draft.canCreate && <option value="create">{copy.createTicket}</option>}
            {draft.target && <option value="close">{copy.closeTicket(draft.target.number)}</option>}
            <option value="clarify">{copy.askMore}</option>
          </Select>
        </Field>
        {mode === "create" && <>
          <Field label={copy.ticketTitle}>
            <Input value={title} onChange={event => setTitle(event.target.value)} maxLength={100} required />
          </Field>
          <Field label={copy.ticketDescription}>
            <Textarea value={description} onChange={event => setDescription(event.target.value)} maxLength={10000} required />
          </Field>
        </>}
        <Field label={copy.replyTo(draft.chatName)}>
          <Textarea value={reply} onChange={event => setReplies({ ...replies, [mode]: event.target.value })} maxLength={1800} required />
        </Field>
      </> : <dl className="grid gap-x-3 gap-y-1 text-sm sm:grid-cols-[auto_minmax(0,1fr)] [&_dt]:text-muted-foreground">
        {mode === "create" && <><dt>{copy.newTicket}</dt><dd className="[overflow-wrap:anywhere]"><strong className="font-semibold">{title}</strong>
          {description.trim() !== draft.text.trim() && <span className="block whitespace-pre-wrap">{description}</span>}</dd></>}
        {mode === "close" && draft.target && <><dt>{copy.closeTicket(draft.target.number)}</dt><dd className="[overflow-wrap:anywhere]">{[draft.target.title, copy.moveToDone, ...ends].join(" · ")}</dd></>}
        <dt>{copy.reply}</dt><dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">{shownReply(reply, mode === "create" ? `${projectKey}-…` : mode === "close" ? draft.target?.number : undefined)}</dd>
      </dl>}
      {editing && ends.length > 0 && <p className="text-sm text-muted-foreground">{ends.join(" · ")}</p>}
      {!!draft.suggestion.evidence.length && <Disclosure title={copy.why}>
        <ul className="list-disc space-y-1 break-words pl-5 text-sm text-muted-foreground">
          {draft.suggestion.evidence.map((item, index) => <li key={index}>{item}</li>)}
        </ul>
      </Disclosure>}
      <div className="flex flex-wrap items-center gap-2">
        <Button ref={primary} type="submit" disabled={!ready}>{copy.send[mode]}</Button>
        <Button type="button" variant="outline" aria-expanded={editing} disabled={editing && !ready} onClick={() => setEditing(!editing)}>{editing ? copy.done : copy.edit}</Button>
        <Button type="button" variant="ghost" className="text-muted-foreground" onClick={dismissSoon}>{copy.dismiss}</Button>
      </div>
      {error && <Notice>{error}</Notice>}
    </form>}
  </div>;
}

function Countdown({ until, text }: { until: number; text: (seconds: number) => string }) {
  return text(useSecondsLeft(until));
}

export function LineAiReviews({ projectId, projectKey, connected }: { projectId: ProjectSummary["_id"]; projectKey: string; connected: boolean }) {
  const copy = useLineCopy();
  const { results, status, loadMore } = useLineAiReviews(projectId);
  const replies = useLineAiReplies(projectId);
  const drafts = results.filter(item => item.state === "review");
  const unavailableCount = results.length - drafts.length;
  const { retryReply } = useLineAiReviewActions();
  const { busy, error, run } = useLineAiTask();
  const heading = useRef<HTMLHeadingElement>(null);
  // Before a provider is connected there is nothing to suggest, and connecting it comes first.
  if (!connected && !results.length && !replies.results.length) return null;
  return <Section as="section" className="grid gap-3">
    <h3 ref={heading} tabIndex={-1} className="font-semibold outline-none">{copy.suggestions}{drafts.length > 0 && ` (${drafts.length}${status === "Exhausted" ? "" : "+"})`}</h3>
    {status === "LoadingFirstPage" && <Loading label={copy.loadingSuggestions} />}
    {status === "Exhausted" && !results.length && <p className="text-sm text-muted-foreground">{copy.noSuggestions}</p>}
    {drafts.map(draft => <Suggestion key={draft._id} draft={draft} projectKey={projectKey} nextFocus={() => heading.current} />)}
    {unavailableCount > 0 && <Notice tone="info">
      {copy.unavailable(unavailableCount)}
    </Notice>}
    {(status === "CanLoadMore" || status === "LoadingMore") &&
      <Button type="button" size="sm" variant="outline" className="justify-self-start"
        busy={status === "LoadingMore"} onClick={() => loadMore(25)}>
        {status === "LoadingMore" ? copy.loading : copy.moreSuggestions}
      </Button>}
    {!!replies.results.length && <Disclosure className="border-t" title={copy.recentReplies}>
      <ul className="grid gap-2">{replies.results.map(reply => <li key={reply._id}
        className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span>{reply.number ? `${reply.number} · ` : ""}{copy.replyStates[reply.state]}</span>
        {reply.canRetry && <Button type="button" size="sm" variant="outline" disabled={busy}
          onClick={() => void run(async () => { await retryReply({ replyId: reply._id }); })}>{copy.retryReply}</Button>}
      </li>)}</ul>
      {(replies.status === "CanLoadMore" || replies.status === "LoadingMore") &&
        <Button type="button" size="sm" variant="outline" className="mt-2"
          busy={replies.status === "LoadingMore"} onClick={() => replies.loadMore(20)}>
          {replies.status === "LoadingMore" ? copy.loading : copy.moreReplies}
        </Button>}
    </Disclosure>}
    {error && <Notice>{error}</Notice>}
  </Section>;
}
