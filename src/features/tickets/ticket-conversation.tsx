import { ExternalLink, FileCode2, Link2, MessageCircle, Paperclip, PlayCircle, Reply } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button, IconButton, buttonVariants } from "@/components/ui/button";
import { Loading } from "@/components/ui/loading";
import { Surface } from "@/components/ui/surface";
import { useI18n } from "@/lib/i18n";
import type { Id } from "@convex/_generated/dataModel";
import { formatClock, type MediaItem, type Ticket } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { MessageEvidenceInput } from "../../../shared/ticket-evidence";
import { TicketReplyForm } from "./ticket-reply-form";
import { AskMessage } from "@/features/questions/ask-message";
import { useConversation, useOpenReplyRequest, type TicketMessage as Message } from "./adapters/conversation";
import { isDraftSubmitting } from "./draft";
import { useTicketReplyDraft, type QuotedTicketMessage } from "./reply-drafts";
import { expectsPlainAnswer } from "../../../shared/ticket-state";

export type AvailableMessageEvidence = Extract<NonNullable<Message["evidence"]>, { available: true }>;

type Props = {
  ticket: Ticket;
  onOpenMedia: (key: string) => void;
  onOpenEvidence: (evidence: AvailableMessageEvidence) => void;
  evidenceRequest?: { item: MessageEvidenceInput; nonce: number } | null;
} & (
  { role: "staff"; children?: never; onOpenAsk?: never; focusReply?: never; onReplyFocused?: never }
  | { role: "customer"; children: ReactNode; onOpenAsk?: (askId: string) => void; focusReply?: boolean; onReplyFocused?: () => void }
);

export function TicketConversation(props: Props) {
  if (!props.ticket.hasCustomerOwner || props.ticket.lifecycle !== "active") return props.children;
  return props.role === "customer"
    ? <ConversationThread key={props.ticket._id} {...props} />
    : <ConversationDisclosure key={props.ticket._id} {...props} />;
}

function ConversationDisclosure(props: Extract<Props, { role: "staff" }>) {
  const { t } = useI18n();
  const customerReplied = props.ticket.status !== "done" && (props.ticket.latestReply?.role === "customer"
    || props.ticket.status === "waiting" && !props.ticket.openAsks?.length && props.ticket.latestReply?.answeredCustomerRequest === true);
  const [open, setOpen] = useState(props.ticket.status === "waiting" || customerReplied);
  const [visited, setVisited] = useState(open);
  const id = useId();
  useEffect(() => {
    if (!props.evidenceRequest) return;
    setVisited(true);
    setOpen(true);
  }, [props.evidenceRequest]);
  return <Surface as="section" className="py-0">
    <Button type="button" variant="ghost" className="w-full justify-start px-0" aria-controls={id}
      aria-expanded={open} onClick={() => { setVisited(true); setOpen(!open); }}>
      <MessageCircle aria-hidden />{t("ticketConversation")}
      {customerReplied && !open && <span className="ml-auto text-xs text-primary">{t("threadCustomerReplied")}</span>}
    </Button>
    <div id={id} hidden={!open} className="pb-3">
      {visited && <ConversationThread {...props} evidenceRequest={open ? props.evidenceRequest : null} />}
    </div>
  </Surface>;
}

function ConversationThread({ ticket, role, children, onOpenMedia, onOpenEvidence, evidenceRequest, onOpenAsk, focusReply: replyWanted, onReplyFocused }: Props) {
  const { t, formatDate } = useI18n();
  const id = useId();
  const textarea = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const { messages, send } = useConversation(ticket._id, true);
  const replyDraft = useTicketReplyDraft(ticket._id, ticket.projectId);
  const { owner } = replyDraft;
  const handledEvidence = useRef(0);
  const draft = useSyncExternalStore(owner.subscribe, owner.getSnapshot);
  const loading = messages.status === "LoadingFirstPage";
  const writable = ticket.status !== "done";
  const canQuote = writable && !isDraftSubmitting(draft) && !draft.retryLocked;
  const mediaFromReplies = new Set(ticket.replyMediaKeys ?? []);
  const openingMedia = role === "customer" ? ticket.media.filter(file => !mediaFromReplies.has(file.key)) : [];
  const visibleIds = new Set(messages.results.map(message => message._id));
  const needsReply = role === "customer" && expectsPlainAnswer(ticket);
  const hasQuestion = needsReply && ticket.latestReply?.awaitingCustomer === true;
  const promptTitle = t(hasQuestion ? "feedNeedsReply" : "feedWaitingUpdate");
  const question = useOpenReplyRequest(ticket._id, hasQuestion);
  const currentAnswer = needsReply && (question || !hasQuestion)
    ? { version: ticket.version, request: question?._id ?? null }
    : undefined;

  useLayoutEffect(() => {
    if (loading || !evidenceRequest || evidenceRequest.nonce === handledEvidence.current) return;
    handledEvidence.current = evidenceRequest.nonce;
    if (!canQuote) return;
    replyDraft.update({ evidence: evidenceRequest.item });
    textarea.current?.focus({ preventScroll: true });
    textarea.current?.scrollIntoView({ block: "nearest" });
  }, [evidenceRequest, canQuote, loading, replyDraft]);

  // Opened to answer a written request: put the cursor in the reply box once it is ready.
  const replyReady = Boolean(replyWanted) && !loading && (!hasQuestion || Boolean(question));
  const answerable = Boolean(currentAnswer);
  useEffect(() => {
    if (!replyReady) return;
    // A reply being sent or retried keeps exactly what it was sent with.
    if (answerable && replyDraft.canQuote()) replyDraft.update({ answer: { version: ticket.version, request: question?._id ?? null }, ...(question ? { replyTo: question } : {}) });
    textarea.current?.focus();
    onReplyFocused?.();
  }, [replyReady, answerable, ticket.version, question, replyDraft, onReplyFocused]);

  function focusReply(message: QuotedTicketMessage) {
    replyDraft.update({ replyTo: message });
    textarea.current?.focus();
  }

  function focusMessage(messageId: Id<"ticketMessages">) {
    const target = list.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(messageId)}"]`);
    target?.focus();
  }

  return <div className="min-w-0 space-y-4">
    {role === "customer" && <Surface as="article" className="min-w-0"><Post label={t(ticket.origin === "staff" ? "threadTeam" : "threadYou")} role={ticket.origin} time={formatDate(ticket.createdAt)}>
      {children}
      {openingMedia.length > 0 && <Button type="button" variant="outline" className="whitespace-normal"
        onClick={() => onOpenMedia(openingMedia[0].key)}>
        <Paperclip aria-hidden />{t("detailMedia", { count: openingMedia.length })}
      </Button>}
    </Post></Surface>}
    {needsReply && <Surface as="aside" aria-label={promptTitle} className="flex min-w-0 flex-wrap items-center gap-2 border-primary/40 bg-primary/10">
      <div className="min-w-0 flex-1 basis-52 space-y-1">
        <p className="text-sm font-semibold">{promptTitle}</p>
        {!hasQuestion && <p className="text-sm text-foreground">{t("threadWaitingUpdateHint")}</p>}
        {question?.body && <p className="line-clamp-3 whitespace-pre-wrap text-sm text-foreground">{question.body}</p>}
      </div>
      <Button type="button" disabled={loading || !canQuote || !currentAnswer} onClick={() => {
        replyDraft.update({ answer: currentAnswer });
        if (question) focusReply(question);
        else textarea.current?.focus();
      }}>{t(hasQuestion ? "threadAnswerQuestion" : "threadWriteUpdate")}</Button>
    </Surface>}
    <section aria-labelledby={id} className="space-y-2">
      <h3 id={id} className={cn("text-sm font-semibold", role === "staff" && "sr-only")}>{t("threadReplies")}</h3>
      {loading ? <Loading /> : <>
        {(messages.status === "CanLoadMore" || messages.status === "LoadingMore") &&
          <Button type="button" size="sm" variant="outline" busy={messages.status === "LoadingMore"}
            onClick={() => messages.loadMore(10)}>{t("loadOlderMessages")}</Button>}
        {messages.results.length
          ? <ol ref={list} className="divide-y divide-border/70">
            {[...messages.results].reverse().map(message => <ThreadMessage key={message._id}
              message={message} viewerRole={role} onOpenAsk={onOpenAsk} onReply={canQuote ? () => focusReply(message) : undefined}
              onJump={message.inReplyTo && visibleIds.has(message.inReplyTo) ? () => focusMessage(message.inReplyTo!) : undefined}
              onOpenMedia={onOpenMedia} onOpenEvidence={onOpenEvidence} />)}
          </ol>
          : <p className="text-sm text-muted-foreground">{t("noTicketMessages")}</p>}
      </>}
      {!loading && <TicketReplyForm draft={replyDraft} state={draft} ticket={ticket} role={role} writable={writable}
        textarea={textarea} send={send} needsAnswer={needsReply} currentAnswer={currentAnswer} />}
    </section>
  </div>;
}

/** Avatar, author line and content share one grid, so text lines up under the name. */
function Post({ label, role, time, action, children }: { label: string; role: Message["role"]; time: string; action?: ReactNode; children: ReactNode }) {
  const { t } = useI18n();
  return <div className="grid min-w-0 grid-cols-[1.5rem_minmax(0,1fr)] gap-x-2 gap-y-1">
    <span aria-hidden className={cn("grid size-6 place-items-center rounded-full text-xs font-semibold",
      role === "staff" ? "bg-primary/10 text-primary" : "bg-muted text-foreground")}>{[...label][0]}</span>
    <div className="flex min-w-0 items-start gap-2">
      <div className="flex min-h-6 min-w-0 flex-1 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        <span className="text-control font-semibold text-foreground">{label}</span>
        {role === "staff" && <span>{t("threadStaff")}</span>}
        <span>{time}</span>
      </div>
      {/* A 44 px button overlaps the space around this 24 px line instead of stretching it. */}
      {action && <div className="flex h-6 shrink-0 items-center">{action}</div>}
    </div>
    <div className="col-start-2 min-w-0 space-y-1.5">{children}</div>
  </div>;
}

/** One quote look for replies, files and notes. */
const quoteStyle = "block w-full rounded-r-md border-l-2 border-primary/50 bg-primary/5 px-2 py-1 text-start text-xs text-muted-foreground";
const quoteButton = "transition-colors hover:bg-primary/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-control";

function ThreadMessage({ message, viewerRole, onReply, onJump, onOpenMedia, onOpenEvidence, onOpenAsk }: {
  message: Message; viewerRole: Message["role"]; onReply?: () => void; onOpenAsk?: (askId: string) => void;
  onJump?: () => void; onOpenMedia: (key: string) => void; onOpenEvidence: (evidence: AvailableMessageEvidence) => void;
}) {
  const { t, formatDate } = useI18n();
  const author = (role: Message["role"]) => t(role === viewerRole && role === "customer" ? "threadYou" : role === "staff" ? "threadTeam" : "threadCustomer");
  const quote = message.quote;
  const quoteText = quote && [
    author(quote.role),
    quote.link?.kind === "page" ? quote.link.title : quote.body || quote.link?.url || (quote.hasMedia && t("feedAttachmentReply")),
  ].filter(Boolean).join(" · ");
  return <li data-message-id={message._id} tabIndex={-1}
    className="min-w-0 py-2 focus-visible:rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
    <Post label={author(message.role)} role={message.role} time={formatDate(message._creationTime)}
      action={onReply && <IconButton size="sm" className="text-muted-foreground" hint={t("threadReply")} onClick={onReply}
        label={t("threadReplyTo", { name: author(message.role), date: formatDate(message._creationTime) })}>
        <Reply aria-hidden />
      </IconButton>}>
      {quoteText && (onJump
        ? <button type="button" onClick={onJump} className={cn(quoteStyle, quoteButton)}><span className="line-clamp-2">{quoteText}</span></button>
        : <p className={quoteStyle}><span className="line-clamp-2">{quoteText}</span></p>)}
      {message.evidence && <MessageEvidence evidence={message.evidence} onOpen={onOpenEvidence} />}
      {message.ask && <AskMessage ask={message.ask} onOpen={onOpenAsk} />}
      {!message.ask && message.body && <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{message.body}</p>}
      {message.link && <MessageLink link={message.link} onQuote={onReply} />}
      {message.media.length > 0 && <ul className="flex flex-wrap gap-2" aria-label={t("detailMedia", { count: message.media.length })}>
        {message.media.map(file => <li key={file.key} className="min-w-0 max-w-full">
          <ReplyMedia file={file} open={() => onOpenMedia(file.key)} />
        </li>)}
      </ul>}
    </Post>
  </li>;
}

function MessageLink({ link, onQuote }: { link: NonNullable<Message["link"]>; onQuote?: () => void }) {
  const { t } = useI18n();
  const hosted = link.kind === "page";
  const external = link.kind === "external" ? new URL(link.url) : undefined;
  const title = external?.hostname || (link.kind === "page" && link.title) || t("threadHostedPage");
  return <div className={cn("min-w-0 rounded-lg border p-2", hosted ? "border-primary/20 bg-primary/5" : "bg-muted/40")}>
    <div className="flex min-w-0 items-start gap-2">
      {hosted ? <FileCode2 className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden /> : <Link2 className="mt-0.5 size-4 shrink-0" aria-hidden />}
      <div className="min-w-0">
        <p className="text-sm font-medium [overflow-wrap:anywhere]">{title}</p>
        <p className="text-xs text-muted-foreground">{t(hosted ? "threadHostedPage" : "threadExternalLink")}</p>
        {external && external.pathname !== "/" && <p className="truncate text-xs text-muted-foreground" title={external.pathname}>{external.pathname}</p>}
      </div>
    </div>
    <div className="flex flex-wrap items-center gap-1">
      {link.url ? <a className={buttonVariants({ variant: "ghost", size: "sm" }) + " min-h-control max-w-full"}
        href={link.url} target="_blank" rel="noopener noreferrer"
        aria-label={t(hosted ? "openPageNamed" : "threadOpenLinkNamed", { name: title })}>
        {t(hosted ? "openPage" : "threadOpenLink")}<ExternalLink aria-hidden />
      </a> : <p className="py-2 text-xs text-muted-foreground">{t("threadPageUnavailable")}</p>}
      {hosted && link.url && onQuote && <Button type="button" variant="ghost" size="sm" onClick={onQuote} aria-label={t("threadQuoteLinkNamed", { name: title })}>{t("threadQuoteLink")}</Button>}
    </div>
  </div>;
}

function MessageEvidence({ evidence, onOpen }: {
  evidence: NonNullable<Message["evidence"]>;
  onOpen: (evidence: AvailableMessageEvidence) => void;
}) {
  const { t } = useI18n();
  if (!evidence.available) {
    return <p className={quoteStyle}>
      {t(evidence.kind === "annotation" ? "threadQuotedNoteUnavailable" : "threadQuotedFileUnavailable")}
    </p>;
  }
  if (evidence.kind === "media") {
    return <button type="button" onClick={() => onOpen(evidence)}
      className={cn(quoteStyle, quoteButton)}>
      <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
        {evidence.mediaType.startsWith("video/")
          ? <PlayCircle className="size-3.5 shrink-0 text-primary" aria-hidden />
          : <Paperclip className="size-3.5 shrink-0 text-primary" aria-hidden />}
        <span className="min-w-0 font-mono [overflow-wrap:anywhere]">{evidence.mediaName}</span>
        <span className="ml-auto shrink-0 font-semibold text-primary">{t("threadShowSource")}<span aria-hidden> →</span></span>
      </span>
    </button>;
  }
  const isMoment = evidence.annotationKind === "time";
  const time = isMoment ? formatClock(evidence.time ?? 0) : "";
  const heading = isMoment
    ? t("threadAboutMoment", { file: evidence.mediaName, time })
    : t("threadAboutNote", { file: evidence.mediaName, label: evidence.label });
  return <button type="button" onClick={() => onOpen(evidence)}
    className={cn(quoteStyle, quoteButton, "space-y-0.5")}>
    <span className="flex min-w-0 items-center gap-1.5 font-medium text-foreground">
      {isMoment
        ? <span className="inline-flex shrink-0 items-center rounded bg-primary px-1.5 font-mono font-semibold text-primary-foreground">{time}</span>
        : <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-bold text-primary-foreground">{evidence.label}</span>}
      <span className="min-w-0 [overflow-wrap:anywhere]">{heading}</span>
      <span className="ml-auto shrink-0 font-semibold text-primary">{t("threadShowSource")}<span aria-hidden> →</span></span>
    </span>
    <span className="line-clamp-2 block text-muted-foreground">{evidence.text}</span>
  </button>;
}

function ReplyMedia({ file, open }: { file: MediaItem; open: () => void }) {
  const { t } = useI18n();
  return <Button type="button" variant="outline" className="max-w-full justify-start whitespace-normal text-start" onClick={open} aria-label={t("threadOpenAttachment", { name: file.name })}>
    {file.type.startsWith("image/") ? <img src={file.url} width={56} height={40} loading="lazy" alt="" className="h-10 w-14 shrink-0 rounded object-cover" />
      : <PlayCircle aria-hidden />}
    <span className="min-w-0 [overflow-wrap:anywhere]">{file.name}</span>
  </Button>;
}
