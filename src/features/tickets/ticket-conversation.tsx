import { lazy, Suspense, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { Loading } from "@/components/ui/loading";
import { MediaThumbs } from "@/components/media-thumbs";
import { useI18n } from "@/lib/i18n";
import { ticketHistoryCopy } from "@/lib/ticket-history-copy";
import type { Id } from "@convex/_generated/dataModel";
import type { Ticket } from "@/lib/types";
import { cn } from "@/lib/utils";
import type { MessageEvidenceInput } from "../../../shared/ticket-evidence";
import { TicketReplyForm } from "./ticket-reply-form";
import { isSending, useConversation, useOpenReplyRequest, useTicketProgress, type TicketMessage as Message } from "./adapters/conversation";
import { ChatList } from "./chat/chat-list";
import { chatDays, type Entry } from "./chat/items";
import type { AvailableMessageEvidence } from "./chat/message-evidence";
import { progressLines } from "./chat/progress";
import { useTicketReplyDraft, type QuotedTicketMessage } from "./reply-draft";
import { expectsPlainAnswer } from "../../../shared/ticket-state";

// Staff only, so a customer never loads it.
const LineReads = lazy(() => import("./line-reads").then(module => ({ default: module.LineReads })));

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
  const { t, language } = useI18n();
  const id = useId();
  const textarea = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const { messages, send: sendMessage } = useConversation(ticket._id, role);
  const progress = useTicketProgress(ticket._id);
  const [justSent, setJustSent] = useState(false);
  const send = async (args: Parameters<typeof sendMessage>[0]) => {
    await sendMessage(args);
    setJustSent(true);
  };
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
  const complete = messages.status === "Exhausted";
  const needsReply = role === "customer" && expectsPlainAnswer(ticket);
  const hasQuestion = needsReply && ticket.latestReply?.awaitingCustomer === true;
  const question = useOpenReplyRequest(ticket._id, hasQuestion);
  const currentAnswer = needsReply && (question || !hasQuestion)
    ? { version: ticket.version, request: question?._id ?? null }
    : undefined;

  const keyWord = ticketHistoryCopy[language].key;
  const nameOf = (message: Message) => message.keyName ? `${keyWord} ${message.keyName}`
    : message.lineName !== undefined ? ["LINE", message.lineName].filter(Boolean).join(" · ") : undefined;
  const entries: Entry[] = [...shown].reverse().map(message => ({ id: message._id, role: message.role, at: message._creationTime, message, name: nameOf(message), open: isSending(message) }));
  // The text the issue began with is its first message. Staff read it above the chat.
  if (role === "customer" && complete) entries.unshift({ id: "opening", role: ticket.origin, at: ticket.createdAt });
  const lines = progress && progressLines(progress, {
    since: complete ? 0 : messages.results.at(-1)?._creationTime, confirmed: ticket.status === "done" && ticket.customerCheck === "confirmed",
  });
  const days = chatDays(entries, lines ?? [], { mine: role });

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
    {loading ? <Loading /> : <>
      {(messages.status === "CanLoadMore" || messages.status === "LoadingMore") &&
        <Button type="button" size="sm" variant="ghost" busy={messages.status === "LoadingMore"}
          onClick={() => messages.loadMore(10)}>{t("loadOlderMessages")}</Button>}
      <ChatList listRef={list} className="pb-2" days={days} mine={role} justSent={justSent}
        opening={<>
          {children}
          {openingMedia.length > 0 && <Button type="button" variant="ghost" wrap className="-ms-2 px-2" aria-label={t("detailMedia", { count: openingMedia.length })}
            onClick={() => onOpenMedia(openingMedia[0].key)}>
            <MediaThumbs media={openingMedia} />{openingMedia.length > 1 && openingMedia.length}
          </Button>}
        </>}
        onReply={canQuote ? focusReply : undefined} onJump={focusMessage} canJump={messageId => visibleIds.has(messageId)}
        onOpenAsk={onOpenAsk} onOpenMedia={onOpenMedia} onOpenPage={onOpenPage} onOpenEvidence={onOpenEvidence} />
      <TicketReplyForm draft={replyDraft} state={draft} ticket={ticket} role={role} writable={writable} divided={days.length > 0}
        textarea={textarea} send={send} needsAnswer={needsReply} currentAnswer={currentAnswer} question={question} questionLast={Boolean(question) && shown[0]?._id === question?._id}
        onAnswer={() => {
          replyDraft.update({ answer: currentAnswer });
          if (question) focusReply(question);
        }} />
      {role === "staff" && <Suspense><LineReads ticketId={ticket._id} /></Suspense>}
    </>}
  </section>;
}
