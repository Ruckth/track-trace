import { lazy, Suspense, useId, useLayoutEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Loading } from "@/components/ui/loading";
import { useI18n } from "@/lib/i18n";
import type { Id } from "@convex/_generated/dataModel";
import type { Ticket } from "@/lib/types";
import type { MessageEvidenceInput } from "../../../shared/ticket-evidence";
import { ChatList } from "./chat/chat-list";
import type { AvailableMessageEvidence } from "./chat/message-evidence";
import { useThread } from "./chat/use-thread";
import { firstOfEach, OurTeam } from "./line-writer";
import { TicketReplyForm } from "./ticket-reply-form";

const LineReads = lazy(() => import("./line-reads").then(module => ({ default: module.LineReads })));

type Props = {
  ticket: Ticket;
  onOpenMedia: (key: string) => void;
  /** Opens a template page over the Ticket. */
  onOpenPage?: (pageId: Id<"ticketPages">) => void;
  onOpenEvidence: (evidence: AvailableMessageEvidence) => void;
  evidenceRequest?: { item: MessageEvidenceInput; nonce: number } | null;
  focusReply?: boolean; onReplyFocused?: () => void;
};

/** The conversation as staff read it, inside the Ticket page. Customers have chat/customer-chat.tsx. */
export function TicketConversation(props: Props) {
  if (props.ticket.lifecycle !== "active") return null;
  if (!props.ticket.hasCustomerOwner) return <Suspense><LineReads ticketId={props.ticket._id} /></Suspense>;
  return <ConversationThread key={props.ticket._id} {...props} />;
}

function ConversationThread({ ticket, onOpenMedia, onOpenPage, onOpenEvidence, evidenceRequest, focusReply: replyWanted, onReplyFocused }: Props) {
  const { t } = useI18n();
  const id = useId();
  const textarea = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const thread = useThread({ ticket, role: "staff", textarea, replyWanted, onReplyFocused });
  const { messages, draft, loading, canQuote, shown, question } = thread;
  const visibleIds = new Set(shown.map(message => message._id));
  // Where a name stands, newest first, so each person in LINE is asked about once.
  const named = thread.days.flatMap(day => day.items).flatMap(item => item.kind === "message" && item.first && item.entry.message ? [item.entry.message] : []);
  const offersTeam = firstOfEach(named.reverse());

  const handledEvidence = useRef(0);
  useLayoutEffect(() => {
    if (loading || !evidenceRequest || evidenceRequest.nonce === handledEvidence.current) return;
    handledEvidence.current = evidenceRequest.nonce;
    if (!canQuote) return;
    draft.update({ evidence: evidenceRequest.item });
    textarea.current?.focus({ preventScroll: true });
    textarea.current?.scrollIntoView({ block: "nearest" });
  }, [evidenceRequest, canQuote, loading, draft]);

  return <section aria-labelledby={id} data-chat className="min-w-0 border-t pt-1">
    <h3 id={id} className="sr-only">{t("ticketConversation")}</h3>
    {loading ? <Loading /> : <>
      {(messages.status === "CanLoadMore" || messages.status === "LoadingMore") &&
        <Button type="button" size="sm" variant="ghost" busy={messages.status === "LoadingMore"}
          onClick={() => messages.loadMore(10)}>{t("loadOlderMessages")}</Button>}
      <ChatList listRef={list} className="pb-2" days={thread.days} mine="staff" justSent={thread.justSent}
        onReply={canQuote ? thread.quote : undefined} canJump={messageId => visibleIds.has(messageId)}
        onJump={messageId => list.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(messageId)}"]`)?.focus()}
        onOpenMedia={onOpenMedia} onOpenPage={onOpenPage} onOpenEvidence={onOpenEvidence} urlOf={key => ticket.media.find(file => file.key === key)?.url}
        besideName={({ _id, linePerson, lineName }) => linePerson && offersTeam.has(_id) && <OurTeam person={linePerson} name={lineName ?? ""} />} />
      <TicketReplyForm draft={draft} state={thread.state} ticket={ticket} role="staff" writable={thread.writable} divided={thread.days.length > 0}
        textarea={textarea} send={thread.send} needsAnswer={thread.needsAnswer} currentAnswer={thread.currentAnswer} question={question} onAnswer={thread.answer} />
      <Suspense><LineReads ticketId={ticket._id} /></Suspense>
    </>}
  </section>;
}
