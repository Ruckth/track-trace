import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { MediaThumbs } from "@/components/media-thumbs";
import { Button } from "@/components/ui/button";
import { Loading } from "@/components/ui/loading";
import { useAnswersGiven } from "@/features/questions/fix-check";
import { ClosingLines } from "@/features/tickets/closing-lines-lazy";
import { useI18n } from "@/lib/i18n";
import type { Ticket } from "@/lib/types";
import { COMPUTER, useMediaQuery } from "@/lib/use-media-query";
import type { Id } from "@convex/_generated/dataModel";
import { TicketReplyForm } from "../ticket-reply-form";
import { useChatCopy } from "./chat-copy";
import { ChatList } from "./chat-list";
import { ChatScroll, type ChatScrollHandle } from "./chat-scroll";
import { DockQuestion } from "./dock-question";
import type { AvailableMessageEvidence } from "./message-evidence";
import { ReplyDock } from "./reply-dock";
import { useChatPages } from "./use-chat-pages";
import { useThread } from "./use-thread";

/** The messages of an issue, and the box to answer in below them. */
export function CustomerChat({ ticket, covered, opening, onOpenMedia, onOpenPage, onOpenEvidence, onOpenAsk, onSeeChange, focusReply, onReplyFocused }: {
  ticket: Ticket;
  /** Something lies over the chat. */
  covered: boolean;
  /** The words the issue began with. */
  opening: ReactNode;
  onOpenMedia: (key: string) => void; onOpenPage?: (pageId: Id<"ticketPages">) => void; onOpenEvidence: (evidence: AvailableMessageEvidence) => void;
  onOpenAsk?: (askId: string) => void; onSeeChange?: () => void;
  focusReply?: boolean; onReplyFocused?: () => void;
}) {
  const { t } = useI18n();
  const copy = useChatCopy();
  const computer = useMediaQuery(COMPUTER);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const scroll = useRef<ChatScrollHandle>(null);
  const [bigger, setBigger] = useState(false);
  const thread = useThread({ ticket, role: "customer", textarea, replyWanted: focusReply && !covered, onReplyFocused });
  const { messages, draft, state, loading, complete, canQuote, writable, question } = thread;
  const pages = useChatPages(messages);
  const { replyTo, answer } = useSyncExternalStore(draft.subscribe, draft.getSelection);
  const notFixed = useAnswersGiven().some(given => given.ticketId === ticket._id && !given.ask && !given.yes && given.status === ticket.status);
  // A closed issue takes no words, and the box may have gone while it was large.
  const large = bigger && writable;

  // On a computer the box is ready for typing. On a phone that would open the keyboard over what there is to read.
  const ready = computer && !loading && writable && !covered;
  useEffect(() => {
    const focused = document.activeElement;
    if (ready && (!focused || focused === document.body || focused.id === "customer-ticket-detail")) textarea.current?.focus({ preventScroll: true });
  }, [ready]);

  const fromReplies = new Set(ticket.replyMediaKeys ?? []);
  const openingMedia = ticket.media.filter(file => !fromReplies.has(file.key));
  const quiet = complete && !messages.results.length;

  // An arrow function: the React compiler loses a named one here.
  const send = async (args: Parameters<typeof thread.send>[0]) => {
    setBigger(false);
    scroll.current?.toEnd();
    await thread.send(args);
  };

  return <>
    <div hidden={large} className={large ? undefined : "flex min-h-0 flex-1 flex-col"}>
      {loading ? <div className="flex-1 px-3 pt-3"><Loading rows={3} /></div> : <ChatScroll ref={scroll} ticketId={ticket._id} mine="customer" entries={thread.entries} messages={messages} pages={pages}>
        <ChatList days={thread.days} mine="customer" justSent={thread.justSent}
          opening={<>
            {opening}
            {openingMedia.length > 0 && <Button type="button" variant="ghost" wrap className="-ms-2 px-2" aria-label={t("detailMedia", { count: openingMedia.length })}
              onClick={() => onOpenMedia(openingMedia[0].key)}>
              <MediaThumbs media={openingMedia} />{openingMedia.length > 1 && openingMedia.length}
            </Button>}
          </>}
          onReply={canQuote ? thread.quote : undefined} onJump={messageId => void scroll.current?.jumpTo(messageId)}
          onOpenAsk={onOpenAsk} onOpenMedia={onOpenMedia} onOpenPage={onOpenPage} onOpenEvidence={onOpenEvidence} />
        {quiet && ticket.status === "new" && ticket.origin === "customer" && <p className="pt-3 text-center text-xs text-muted-foreground">{copy.sentHere}</p>}
        {ticket.status === "done" && <div className="[&:not(:empty)]:pt-3"><ClosingLines ticketId={ticket._id} /></div>}
      </ChatScroll>}
    </div>
    <ReplyDock bigger={large} onSmaller={() => setBigger(false)}>{typing => <>
      <DockQuestion ticket={ticket} typing={typing} hasWords={Boolean(state.description.trim())} onOpenAsk={onOpenAsk} onSeeChange={onSeeChange}
        written={question && answer !== null && replyTo?._id !== question._id && thread.shown.at(0)?._id !== question._id ? question.body || t("threadTeamWaits") : undefined} onWrite={thread.answer} />
      <TicketReplyForm draft={draft} state={state} ticket={ticket} role="customer" writable={writable} divided={false} textarea={textarea} send={send}
        needsAnswer={thread.needsAnswer} currentAnswer={thread.currentAnswer} question={question} onAnswer={thread.answer}
        bigger={large} onBigger={setBigger} notFixed={notFixed && !thread.needsAnswer} />
    </>}</ReplyDock>
  </>;
}
