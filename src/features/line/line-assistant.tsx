import { Undo2 } from "lucide-react";
import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { ConvexError } from "convex/values";
import { toast } from "sonner";
import { AlertDialog } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Disclosure } from "@/components/ui/disclosure";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Loading } from "@/components/ui/loading";
import { Notice } from "@/components/ui/notice";
import { Select } from "@/components/ui/select";
import { Surface } from "@/components/ui/surface";
import { Textarea } from "@/components/ui/textarea";
import { currentNotices } from "@/features/tickets/operation-notices";
import { HeldAction, useSecondsLeft } from "@/lib/held-action";
import type { ProjectSummary } from "@/lib/types";
import {
  useLineAiReplies, useLineAiReviewActions, useLineAiReviews, useLineAiSettings, useLineAiSetupActions, type LineAiDraft,
} from "./adapters/convex";

export const providerNames = {
  gemini: "Google Gemini", openrouter: "OpenRouter", claude: "Anthropic Claude", openai: "OpenAI",
} as const;
type Provider = keyof typeof providerNames;

const errors: Record<string, string> = {
  LINE_AI_KEY_INVALID: "The provider rejected the API key. Check its permissions.",
  LINE_AI_KEY_REJECTED: "The provider rejected the API key. Check its permissions.",
  LINE_AI_REQUEST_REJECTED: "The provider rejected the request. Check the model access for this key.",
  LINE_AI_QUOTA_EXCEEDED: "The provider reported a billing or quota limit.",
  LINE_AI_RATE_LIMITED: "The provider is rate-limiting requests. Try again shortly.",
  LINE_AI_PROVIDER_UNAVAILABLE: "The provider is unavailable. Try again shortly.",
  LINE_AI_RESPONSE_INVALID: "The provider did not pass the text, image and PDF check.",
  LINE_AI_DISABLED: "The LINE assistant is disabled on this deployment.",
  LINE_AI_NOT_CONFIGURED: "Test and save an API key before resuming.",
  LINE_AI_CONNECTION_CHANGED: "The connection changed while you were testing it. Check the current connection and try again.",
  LINE_AI_DRAFT_UNAVAILABLE: "This suggestion changed or expired. Open the current suggestion to continue.",
  LINE_AI_APPROVAL_CONFLICT: "This suggestion was already handled with a different decision. Check recent replies.",
  LINE_AI_TICKET_NOT_LINKED: "Choose a clarification reply when the Ticket is unavailable in this LINE chat.",
  LINE_AI_CREATE_DISABLED: "Ticket creation is disabled for this chat.",
  LINE_AI_REPLY_REQUIRED: "Enter a reply.",
  LINE_AI_REPLY_TOO_LONG: "Shorten the LINE reply.",
  LINE_AI_REPLY_UNAVAILABLE: "This reply can no longer be retried.",
  NAMED_STAFF_REQUIRED: "Sign in with a named staff account to approve this suggestion.",
  LINE_OWNER_NOT_PROJECT_MEMBER: "Update the chat’s Ticket owner to an active Project member.",
  VERSION_CONFLICT: "The Ticket changed. Review its latest version before closing it.",
  REQUIRED_TICKET: "Enter a Ticket title.",
  TITLE_TOO_LONG: "Shorten the Ticket title.",
  DESCRIPTION_TOO_LONG: "Shorten the Ticket description.",
};

const scanWarnings: Record<string, string> = {
  LINE_AI_ATTACHMENT_UNAVAILABLE: "A file could not be read. Check the chat before continuing.",
  LINE_AI_KEY_REJECTED: "The provider rejected the Project API key.",
  LINE_AI_KEY_UNREADABLE: "The saved Project API key could not be opened. Ask an Owner to reconnect it.",
  LINE_AI_QUOTA_EXCEEDED: "The provider reported a billing or quota limit.",
  LINE_AI_RATE_LIMITED: "The provider rate-limited this scan.",
  LINE_AI_DAILY_LIMIT: "This Project reached its daily scan limit.",
  LINE_AI_REQUEST_REJECTED: "The provider declined this scan.",
  LINE_AI_RESPONSE_INVALID: "The provider returned a response that could not be used.",
};

function useLineAiTask() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  /** Returns what went wrong, for a caller whose screen may have closed. */
  async function run(task: () => Promise<void>) {
    setBusy(true);
    setError("");
    try { await task(); }
    catch (failure) {
      const code = failure instanceof ConvexError ? failure.data?.code : undefined;
      const text = errors[code] ?? "The action could not be completed.";
      setError(text);
      return text;
    } finally { setBusy(false); }
  }
  return { busy, error, run };
}

type Settings = NonNullable<ReturnType<typeof useLineAiSettings>>;

export function LineAiSetup({ projectId, settings, owner }: {
  projectId: ProjectSummary["_id"]; settings: Settings; owner: boolean;
}) {
  const { testAndSave, disable, setPaused } = useLineAiSetupActions();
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
      toast.success("Provider verified and saved");
    });
  }

  return <Surface as="section" className="grid gap-3">
    <div className="flex flex-wrap items-center gap-2">
      <h3 className="font-semibold">Project AI connection</h3>
      <Chip>{connection?.enabled ? "Active" : connection?.keyHint ? "Paused" : "Disconnected"}</Chip>
    </div>
    {connection?.keyHint && <p className="text-sm">
      {providerNames[connection.provider]} · {connection.model} · ••••{connection.keyHint}
    </p>}
    {owner && <form className="grid gap-3" onSubmit={submit}>
      <Field label="Provider">
        <Select value={provider}
          onChange={event => setProvider(event.target.value as Provider)} disabled={busy}>
          {Object.entries(providerNames).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </Select>
      </Field>
      <p className="text-sm text-muted-foreground">Model · {settings.models[provider]}</p>
      <Field label="API key">
        <Input name="key" type="password" autoComplete="off" required disabled={busy} maxLength={512} />
      </Field>
      {provider === "gemini" && <p className="text-sm text-muted-foreground">Gemini 4 Neon requires paid Gemini API access.</p>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>{busy ? "Checking…" : "Test and save"}</Button>
        {connection?.keyHint && <Button type="button" variant="outline" disabled={busy} onClick={() => setPause(connection.enabled)}>{connection.enabled ? "Pause assistant" : "Resume assistant"}</Button>}
        {connection?.keyHint && <Button type="button" variant="ghost" className="text-muted-foreground" disabled={busy}
          onClick={() => setDisconnecting(connection.revision)}>Disconnect provider</Button>}
      </div>
    </form>}
    {error && <Notice>{error}</Notice>}
    {connection && <AlertDialog open={disconnecting !== undefined} onOpenChange={open => { if (!open) setDisconnecting(undefined); }} title={`Disconnect ${providerNames[connection.provider]}?`}
      description={`The API key is deleted and must be entered again to use it.${connection.enabled ? " To stop for a while, pause the assistant instead: the key is kept." : ""}`}
      confirmLabel="Disconnect" onConfirm={() => void run(async () => { await disable({ projectId, expectedRevision: disconnecting }); })}
      alternative={connection.enabled ? { label: "Pause assistant", onSelect: () => setPause(true) } : undefined} />}
  </Surface>;
}

const replyStates = {
  pending: "Reply queued", accepted: "Reply accepted by LINE", unknown: "Reply status unknown",
  rejected: "Reply rejected by LINE", suppressed: "Reply paused",
  limited: "LINE reached a limit. Check the rate and message quota before retrying.",
};

type Mode = "create" | "close" | "clarify";
const actionNames = { create: "Create and send", close: "Close and send", clarify: "Send reply" };
const heldText = {
  create: (seconds: number) => `Creating the Ticket and replying in ${seconds} s`,
  close: (seconds: number) => `Closing the Ticket and replying in ${seconds} s`,
  clarify: (seconds: number) => `Replying in ${seconds} s`,
};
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
const stillOpen = ({ unanswered, stepsLeft }: NonNullable<LineAiDraft["target"]>) => [
  unanswered && `Withdraws ${unanswered} unanswered ${unanswered === 1 ? "question" : "questions"}`,
  stepsLeft && `${stepsLeft} ${stepsLeft === 1 ? "step" : "steps"} not done`,
].filter(Boolean);

/** The reply as LINE shows it: the server puts the Ticket number in, or adds it at the end. */
function shownReply(reply: string, number?: string) {
  if (!number) return reply;
  return reply.includes("{ticket}") ? reply.replace(/\{ticket\}/g, number) : `${reply}\n${number}`;
}

function Suggestion({ draft, projectKey, nextFocus }: { draft: LineAiDraft; projectKey: string; nextFocus: () => HTMLElement | null }) {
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
          : mode === "close" && target ? { type: "close", ticketVersion: target.version, seen: { unanswered: target.unanswered, stepsLeft: target.stepsLeft }, reply }
            : { type: "clarify", reply },
      });
      return mode === "clarify" ? "Reply queued" : `${receipt.number} ${mode === "create" ? "created" : "closed"} and reply queued`;
    }), { name: mode });
  }
  function dismissSoon() {
    setEditing(false);
    held.start(settle(async () => { await dismiss({ draftId: draft._id }); return undefined; }), { wait: DISMISS_MS, mustRun: false, name: "dismiss" });
  }

  const name = title.trim() || "message";
  const ends = mode === "close" && draft.target ? stillOpen(draft.target) : [];
  return <div ref={root} className="grid gap-3 border-t pt-3">
    {waiting ? <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
      <span role="status" className="sr-only">{doing === "dismiss" ? `Dismissed “${name}”` : `${actionNames[doing]}: waiting 5 seconds.`}</span>
      <span aria-hidden className="min-w-0 tabular-nums [overflow-wrap:anywhere]">
        {doing === "dismiss" ? `Dismissed “${name}”` : until === undefined ? "Sending…" : <Countdown until={until} text={heldText[doing]} />}
      </span>
      <Button ref={undo} type="button" size="sm" variant="ghost" className="text-primary" busy={until === undefined} onClick={held.stop}><Undo2 aria-hidden />Undo</Button>
      {doing !== "dismiss" && until !== undefined && <Button type="button" size="sm" variant="ghost" onClick={() => void held.now()}>Send now</Button>}
    </div> : <form className="grid gap-3" onSubmit={send}>
      <p className="text-xs text-muted-foreground">{draft.chatName} · {new Date(draft.createdAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}</p>
      <p className="whitespace-pre-wrap break-words rounded-md bg-muted p-3 text-sm">{draft.text}</p>
      {draft.warning && <p className="text-sm text-muted-foreground">
        {scanWarnings[draft.warning] ?? "A model suggestion was unavailable."} Review the message and prepare a response.
      </p>}
      {editing ? <>
        <Field label="Action">
          <Select value={mode} onChange={event => setPicked(event.target.value as Mode)}>
            {draft.canCreate && <option value="create">Create Ticket</option>}
            {draft.target && <option value="close">Close {draft.target.number}</option>}
            <option value="clarify">Ask for clarification</option>
          </Select>
        </Field>
        {mode === "create" && <>
          <Field label="Ticket title">
            <Input value={title} onChange={event => setTitle(event.target.value)} maxLength={100} required />
          </Field>
          <Field label="Ticket description">
            <Textarea value={description} onChange={event => setDescription(event.target.value)} maxLength={10000} required />
          </Field>
        </>}
        <Field label={`Reply to ${draft.chatName}`}>
          <Textarea value={reply} onChange={event => setReplies({ ...replies, [mode]: event.target.value })} maxLength={1800} required />
        </Field>
      </> : <dl className="grid gap-x-3 gap-y-1 text-sm sm:grid-cols-[auto_minmax(0,1fr)] [&_dt]:text-muted-foreground">
        {mode === "create" && <><dt>New Ticket</dt><dd className="[overflow-wrap:anywhere]"><strong className="font-semibold">{title}</strong>
          {description.trim() !== draft.text.trim() && <span className="block whitespace-pre-wrap">{description}</span>}</dd></>}
        {mode === "close" && draft.target && <><dt>Close {draft.target.number}</dt><dd className="[overflow-wrap:anywhere]">{[draft.target.title, "Move to Done", ...ends].join(" · ")}</dd></>}
        <dt>Reply</dt><dd className="whitespace-pre-wrap [overflow-wrap:anywhere]">{shownReply(reply, mode === "create" ? `${projectKey}-…` : mode === "close" ? draft.target?.number : undefined)}</dd>
      </dl>}
      {editing && ends.length > 0 && <p className="text-sm text-muted-foreground">{ends.join(" · ")}</p>}
      {!!draft.suggestion.evidence.length && <Disclosure title="Why this suggestion">
        <ul className="list-disc space-y-1 break-words pl-5 text-sm text-muted-foreground">
          {draft.suggestion.evidence.map((item, index) => <li key={index}>{item}</li>)}
        </ul>
      </Disclosure>}
      <div className="flex flex-wrap items-center gap-2">
        <Button ref={primary} type="submit" className="w-full sm:w-auto sm:min-w-44" disabled={!ready}>{actionNames[mode]}</Button>
        <Button type="button" variant="outline" aria-expanded={editing} disabled={editing && !ready} onClick={() => setEditing(!editing)}>{editing ? "Done" : "Edit"}</Button>
        <Button type="button" variant="ghost" className="text-muted-foreground" onClick={dismissSoon}>Dismiss</Button>
      </div>
      {error && <Notice>{error}</Notice>}
    </form>}
  </div>;
}

function Countdown({ until, text }: { until: number; text: (seconds: number) => string }) {
  return text(useSecondsLeft(until));
}

export function LineAiReviews({ projectId, projectKey, connected }: { projectId: ProjectSummary["_id"]; projectKey: string; connected: boolean }) {
  const { results, status, loadMore } = useLineAiReviews(projectId);
  const replies = useLineAiReplies(projectId);
  const drafts = results.filter(item => item.state === "review");
  const unavailableCount = results.length - drafts.length;
  const { retryReply } = useLineAiReviewActions();
  const { busy, error, run } = useLineAiTask();
  const heading = useRef<HTMLHeadingElement>(null);
  // Before a provider is connected there is nothing to suggest, and connecting it comes first.
  if (!connected && !results.length && !replies.results.length) return null;
  return <Surface as="section" className="grid gap-3">
    <h3 ref={heading} tabIndex={-1} className="font-semibold outline-none">LINE Ticket suggestions{drafts.length > 0 && ` (${drafts.length}${status === "Exhausted" ? "" : "+"})`}</h3>
    {status === "LoadingFirstPage" && <Loading label="Loading suggestions…" />}
    {status === "Exhausted" && !results.length && <EmptyState title="No suggestions to review." />}
    {drafts.map(draft => <Suggestion key={draft._id} draft={draft} projectKey={projectKey} nextFocus={() => heading.current} />)}
    {unavailableCount > 0 && <Notice tone="info">
      {unavailableCount === 1 ? "One suggestion is" : `${unavailableCount} suggestions are`} unavailable because access changed or the request expired.
    </Notice>}
    {(status === "CanLoadMore" || status === "LoadingMore") &&
      <Button type="button" size="sm" variant="outline" className="justify-self-start"
        busy={status === "LoadingMore"} onClick={() => loadMore(25)}>
        {status === "LoadingMore" ? "Loading…" : "Load more suggestions"}
      </Button>}
    {!!replies.results.length && <Disclosure className="border-t" title="Recent replies">
      <ul className="grid gap-2">{replies.results.map(reply => <li key={reply._id}
        className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span>{reply.number ? `${reply.number} · ` : ""}{replyStates[reply.state]}</span>
        {reply.canRetry && <Button type="button" size="sm" variant="outline" disabled={busy}
          onClick={() => void run(async () => { await retryReply({ replyId: reply._id }); })}>Retry reply</Button>}
      </li>)}</ul>
      {(replies.status === "CanLoadMore" || replies.status === "LoadingMore") &&
        <Button type="button" size="sm" variant="outline" className="mt-2"
          busy={replies.status === "LoadingMore"} onClick={() => replies.loadMore(20)}>
          {replies.status === "LoadingMore" ? "Loading…" : "Load more replies"}
        </Button>}
    </Disclosure>}
    {error && <Notice>{error}</Notice>}
  </Surface>;
}
