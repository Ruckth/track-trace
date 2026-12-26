import { ExternalLink, FileCode2, Link2, Paperclip, PlayCircle, Reply } from "lucide-react";
import { lazy, Suspense, useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button, IconButton, buttonVariants } from "@/components/ui/button";
import { Loading } from "@/components/ui/loading";
import { MediaThumbs } from "@/components/media-thumbs";
import { ShortTime } from "@/components/short-time";
import { SmallPicture, VideoStill } from "@/components/small-picture";
import { useI18n } from "@/lib/i18n";
import { ticketHistoryCopy } from "@/lib/ticket-history-copy";
import { firstOfEach, lineAuthor, OurTeam } from "./line-writer";
import type { Id } from "@convex/_generated/dataModel";
import { formatClock, type MediaItem, type Ticket } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { MessageEvidenceInput } from "../../../shared/ticket-evidence";
import { TicketReplyForm } from "./ticket-reply-form";
import { AskMessage, AskState } from "@/features/questions/ask-message";
import { useQuestionCopy } from "@/features/questions/question-copy";
import { isSending, useConversation, useOpenReplyRequest, type TicketMessage as Message } from "./adapters/conversation";
import { useTicketReplyDraft, type QuotedTicketMessage } from "./reply-draft";
import { pageIcon } from "@/features/pages/page-icon";
import { pageName } from "../../../shared/ticket-pages";
import { expectsPlainAnswer } from "../../../shared/ticket-state";

// Staff only, so a customer never loads it.
const LineReads = lazy(() => import("./line-reads").then(module => ({ default: module.LineReads })));

export type AvailableMessageEvidence = Extract<NonNullable<Message["evidence"]>, { available: true }>;

type Props = {
  ticket: Ticket;
  onOpenMedia: (key: string) => void;
  /** Opens a template page over the Ticket. */
  onOpenPage?: (pageId: Id<"ticketPages">) => void;
  onOpenEvidence: (evidence: AvailableMessageEvidence) => void;
  evidenceRequest?: { item: MessageEvidenceInput; nonce: number } | null;
} & (
  { role: "staff"; children?: never; onOpenAsk?: never; focusReply?: boolean; onReplyFocused?: () => void }
  | { role: "customer"; children: ReactNode; onOpenAsk?: (askId: string) => void; focusReply?: boolean; onReplyFocused?: () => void }
);

export function TicketConversation(props: Props) {
  if (props.ticket.lifecycle !== "active") return props.children;
  if (!props.ticket.hasCustomerOwner) return props.role === "staff" ? <Suspense><LineReads ticketId={props.ticket._id} /></Suspense> : props.children;
  return <ConversationThread key={props.ticket._id} {...props} />;
}

function ConversationThread({ ticket, role, children, onOpenMedia, onOpenPage, onOpenEvidence, evidenceRequest, onOpenAsk, focusReply: replyWanted, onReplyFocused }: Props) {
  const { t } = useI18n();
  const id = useId();
  const textarea = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const { messages, send } = useConversation(ticket._id, role);
  const replyDraft = useTicketReplyDraft(ticket._id, ticket.projectId);
  const { owner } = replyDraft;
  const handledEvidence = useRef(0);
  const draft = useSyncExternalStore(owner.subscribe, owner.getSnapshot);
  const loading = messages.status === "LoadingFirstPage";
  const writable = ticket.status !== "done";
  const quoteUnlocked = useSyncExternalStore(replyDraft.subscribe, replyDraft.canQuote);
  const canQuote = writable && quoteUnlocked;
  const mediaFromReplies = new Set(ticket.replyMediaKeys ?? []);
  const openingMedia = role === "customer" ? ticket.media.filter(file => !mediaFromReplies.has(file.key)) : [];
  // A question that still waits stands at the top of the page, so the thread does not repeat it.
  // The questions of a plan came with its page, which is shown only here.
  const waitingAsks = new Set(ticket.openAsks?.map(ask => ask.id));
  const shown = messages.results.filter(message => !message.ask || message.link || !waitingAsks.has(message.ask.id));
  const visibleIds = new Set(shown.map(message => message._id));
  // Newest first, so the mark is offered on what each person wrote last.
  const offersTeam = firstOfEach(shown);
  const needsReply = role === "customer" && expectsPlainAnswer(ticket);
  const hasQuestion = needsReply && ticket.latestReply?.awaitingCustomer === true;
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

  return <section aria-labelledby={id} data-chat className={cn("min-w-0", role === "staff" && "border-t pt-1")}>
    <h3 id={id} className="sr-only">{t("ticketConversation")}</h3>
    {role === "customer" && <div className="pb-2"><Post label={t(ticket.origin === "staff" ? "threadTeam" : "threadYou")} role={ticket.origin} at={ticket.createdAt}>
      {children}
      {openingMedia.length > 0 && <Button type="button" variant="ghost" wrap className="-ms-2 px-2" aria-label={t("detailMedia", { count: openingMedia.length })}
        onClick={() => onOpenMedia(openingMedia[0].key)}>
        <MediaThumbs media={openingMedia} />{openingMedia.length > 1 && openingMedia.length}
      </Button>}
    </Post></div>}
    {loading ? <Loading /> : <>
      {(messages.status === "CanLoadMore" || messages.status === "LoadingMore") &&
        <Button type="button" size="sm" variant="ghost" busy={messages.status === "LoadingMore"}
          onClick={() => messages.loadMore(10)}>{t("loadOlderMessages")}</Button>}
      {shown.length > 0 && <ol ref={list} className={cn("divide-y ", role === "customer" && "border-t ")}>
        {[...shown].reverse().map(message => <ThreadMessage key={message._id}
          message={message} viewerRole={role} offerTeam={offersTeam.has(message._id)} onOpenAsk={onOpenAsk} onReply={canQuote && !isSending(message) ? () => focusReply(message) : undefined}
          onJump={message.inReplyTo && visibleIds.has(message.inReplyTo) ? () => focusMessage(message.inReplyTo!) : undefined}
          onOpenMedia={onOpenMedia} onOpenPage={onOpenPage} onOpenEvidence={onOpenEvidence} />)}
      </ol>}
      <TicketReplyForm draft={replyDraft} state={draft} ticket={ticket} role={role} writable={writable} divided={role === "customer" || shown.length > 0}
        textarea={textarea} send={send} needsAnswer={needsReply} currentAnswer={currentAnswer} question={question} questionLast={Boolean(question) && shown[0]?._id === question?._id}
        onAnswer={() => {
          replyDraft.update({ answer: currentAnswer });
          if (question) focusReply(question);
        }} />
      {role === "staff" && <Suspense><LineReads ticketId={ticket._id} /></Suspense>}
    </>}
  </section>;
}

/** Avatar, author line and content share one grid, so text lines up under the name. */
function Post({ label, role, at, after, action, children }: { label: string; role: Message["role"]; at: number; after?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return <div className="grid min-w-0 grid-cols-[1.5rem_minmax(0,1fr)] gap-x-2 gap-y-1">
    <span aria-hidden className={cn("grid size-6 place-items-center rounded-full text-xs font-semibold",
      role === "staff" ? "bg-primary/10 text-primary" : "bg-muted text-foreground")}>{[...label][0]}</span>
    <div className="flex min-w-0 items-start gap-2">
      <div className="flex min-h-6 min-w-0 flex-1 flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
        <span className="text-control font-semibold text-foreground">{label}</span>
        <ShortTime at={at} clock />
        {after && <span className="flex h-6 items-center">{after}</span>}
      </div>
      {/* A 44 px button overlaps the space around this 24 px line instead of stretching it. */}
      {action && <div className="flex h-6 shrink-0 items-center">{action}</div>}
    </div>
    <div className="col-start-2 min-w-0 space-y-1.5">{children}</div>
  </div>;
}

/** One quote look for replies, files and notes. */
const quoteStyle = "block w-full rounded-r-md border-l-2 border-primary/50 px-2 py-1 text-start text-xs text-muted-foreground";
const quoteButton = "transition-colors hover:bg-primary/10 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring max-md:min-h-control";

function ThreadMessage({ message, viewerRole, offerTeam, onReply, onJump, onOpenMedia, onOpenPage, onOpenEvidence, onOpenAsk }: {
  message: Message; viewerRole: Message["role"]; offerTeam?: boolean; onReply?: () => void; onOpenAsk?: (askId: string) => void;
  onJump?: () => void; onOpenPage?: Props["onOpenPage"]; onOpenMedia: (key: string) => void; onOpenEvidence: (evidence: AvailableMessageEvidence) => void;
}) {
  const { t, formatDate, language } = useI18n();
  const author = (role: Message["role"]) => t(role === viewerRole && role === "customer" ? "threadYou" : role === "staff" ? "threadTeam" : "threadCustomer");
  const quote = message.quote;
  const quoteText = quote && [
    author(quote.role),
    quote.link?.kind === "page" ? pageName(quote.link.title, language) : quote.body || quote.link?.url || (quote.hasMedia && t("feedAttachmentReply")),
  ].filter(Boolean).join(" · ");
  // A plan and its questions are one thing in one message.
  const planShown = message.ask !== undefined && message.link?.kind === "page" && message.link.template !== undefined;
  return <li data-message-id={message._id} tabIndex={-1}
    className="min-w-0 py-2 focus-visible:rounded-md focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring">
    <Post label={message.keyName ? `${author(message.role)} · ${ticketHistoryCopy[language].key} ${message.keyName}`
      : message.lineName !== undefined ? lineAuthor(ticketHistoryCopy[language].team, author(message.role), { lineName: message.lineName, lineTeam: message.lineTeam })
      : author(message.role)} role={message.role} at={message._creationTime}
      after={offerTeam && message.linePerson && <OurTeam person={message.linePerson} name={message.lineName ?? ""} />}
      action={onReply && <IconButton size="sm" className="text-muted-foreground" hint={t("threadReply")} onClick={onReply}
        label={t("threadReplyTo", { name: author(message.role), date: formatDate(message._creationTime) })}>
        <Reply aria-hidden />
      </IconButton>}>
      {quoteText && (onJump
        ? <button type="button" onClick={onJump} className={cn(quoteStyle, quoteButton)}><span className="line-clamp-2">{quoteText}</span></button>
        : <p className={quoteStyle}><span className="line-clamp-2">{quoteText}</span></p>)}
      {message.evidence && <MessageEvidence evidence={message.evidence} onOpen={onOpenEvidence} />}
      {message.ask && !planShown && <AskMessage ask={message.ask} onOpen={onOpenAsk} />}
      {(planShown ? message.ask?.state !== "withdrawn" && message.body !== message.ask?.title : !message.ask) && message.body && <p className="whitespace-pre-wrap break-words text-sm leading-relaxed">{message.body}</p>}
      {message.link?.kind === "page" && message.link.template ? <SharedPageLink link={message.link} ask={message.ask} onOpen={onOpenPage} onAnswer={onOpenAsk} />
        : message.link && message.ask?.state !== "withdrawn" && <MessageLink link={message.link} onQuote={onReply} />}
      {message.media.length > 0 && <ul className="flex flex-wrap gap-2" aria-label={t("detailMedia", { count: message.media.length })}>
        {message.media.map(file => <li key={file.key} className="min-w-0 max-w-full">
          <ReplyMedia file={file} open={() => onOpenMedia(file.key)} />
        </li>)}
      </ul>}
    </Post>
  </li>;
}

/** A template page the team shared: what it is called, how it looks, and one large button. */
function SharedPageLink({ link, ask, onOpen, onAnswer }: { link: Extract<NonNullable<Message["link"]>, { kind: "page" }>; ask?: Message["ask"]; onOpen?: (pageId: Id<"ticketPages">) => void; onAnswer?: (askId: string) => void }) {
  const { t, language } = useI18n();
  const name = pageName(link.title, language), Icon = pageIcon(link.template), questionCopy = useQuestionCopy();
  return <div className="flex min-w-0 items-center gap-3 py-1">
    {link.preview ? <img src={link.preview} alt="" width={56} height={56} className="size-14 shrink-0 rounded-md border object-cover" />
      : <span aria-hidden className="grid size-14 shrink-0 place-items-center rounded-md border text-primary"><Icon className="size-6" /></span>}
    <div className="min-w-0 flex-1">
      <p className="text-sm font-medium leading-5 [overflow-wrap:anywhere]">{name}</p>
      {ask && <AskState ask={ask} />}
    </div>
    {ask?.state === "open" && onAnswer ? <Button type="button" className="shrink-0" onClick={() => onAnswer(ask.id)}>{questionCopy.open}</Button>
      : onOpen && <Button type="button" className="shrink-0" aria-label={t("openPageNamed", { name })} onClick={() => onOpen(link.pageId)}>{t("openPage")}</Button>}
  </div>;
}

function MessageLink({ link, onQuote }: { link: NonNullable<Message["link"]>; onQuote?: () => void }) {
  const { t, language } = useI18n();
  const hosted = link.kind === "page";
  const external = link.kind === "external" ? new URL(link.url) : undefined;
  const title = external?.hostname || (link.kind === "page" && pageName(link.title, language)) || t("threadHostedPage");
  return <div className="min-w-0 py-1">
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
  return <Button type="button" variant="outline" wrap className="justify-start" onClick={open} aria-label={t("threadOpenAttachment", { name: file.name })}>
    {file.type.startsWith("image/") ? <SmallPicture url={file.url} width={56} height={40} loading="lazy" className="h-10 w-14 shrink-0 rounded object-cover" />
      : <VideoStill url={file.url} className="h-10 w-14 rounded" />}
    <span className="min-w-0 [overflow-wrap:anywhere]">{file.name}</span>
  </Button>;
}
