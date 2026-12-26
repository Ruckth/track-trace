import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { toast } from "sonner";
import { MediaThumbs } from "@/components/media-thumbs";
import { Button } from "@/components/ui/button";
import { Loading } from "@/components/ui/loading";
import { useAnswersGiven } from "@/features/questions/fix-check";
import { ClosingLines } from "@/features/tickets/closing-lines-lazy";
import { useI18n } from "@/lib/i18n";
import type { Ticket } from "@/lib/types";
import { lazyWithPreload } from "@/lib/lazy-with-preload";
import { COMPUTER, useMediaQuery } from "@/lib/use-media-query";
import type { Id } from "@convex/_generated/dataModel";
import { formatTicketNumber } from "../../../../shared/ticket-numbers";
import { customerTicketState } from "../../../../shared/ticket-state";
import { quoteOf, type SendArgs, type TicketMessage } from "../adapters/conversation";
import { TicketReplyForm } from "../ticket-reply-form";
import { useChatCopy } from "./chat-copy";
import { ChatList } from "./chat-list";
import { ChatScroll, type ChatScrollHandle } from "./chat-scroll";
import { DockQuestion } from "./dock-question";
import type { Found } from "./find-bar";
import { FindWord } from "./find-word";
import { wordsOf } from "./message";
import type { AvailableMessageEvidence } from "./message-evidence";
import { ConnectionLine } from "./message-way";
import { NextIssue } from "./next-issue";
import { ReplyDock } from "./reply-dock";
import { useChatPages } from "./use-chat-pages";
import { useMissedFailure, useOutbox, useOutgoing, useTaken } from "./use-outbox";
import { useThread } from "./use-thread";

const FindBar = lazyWithPreload(() => import("./find-bar").then(module => module.FindBar));
export const preloadFind = FindBar.preload;

/** The messages of an issue, and the box to answer in below them. */
export function CustomerChat({ ticket, covered, reading, onSeen, finding, opening, onOpenMedia, onOpenPage, onOpenEvidence, onOpenAsk, onOpenNext, onSeeChange, focusReply, onReplyFocused }: {
  ticket: Ticket;
  /** Something lies over the chat. */
  covered: boolean;
  /** What was unread on opening. The chat waits for it, because it opens there. */
  reading: { newFrom?: number } | undefined;
  /** Whether the newest message is on the screen. */
  onSeen: (seen: boolean) => void;
  /** Somebody looks for a word. Its field stands in `slot`, the bar above. */
  finding?: { slot: Element; onClose: () => void };
  /** The words the issue began with. */
  opening: ReactNode;
  onOpenMedia: (key: string) => void; onOpenPage?: (pageId: Id<"ticketPages">) => void; onOpenEvidence: (evidence: AvailableMessageEvidence) => void;
  onOpenAsk?: (askId: string) => void; onSeeChange?: () => void;
  /** Goes on to another issue, at its question when it has one. */
  onOpenNext?: (ticketId: Id<"tickets">, askId?: string) => void;
  focusReply?: boolean; onReplyFocused?: () => void;
}) {
  const { t } = useI18n();
  const copy = useChatCopy();
  const computer = useMediaQuery(COMPUTER);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const scroll = useRef<ChatScrollHandle>(null);
  const [bigger, setBigger] = useState(false);
  const outbox = useOutbox(), outgoing = useOutgoing(outbox, ticket._id);
  const missed = useMissedFailure(outbox);
  const thread = useThread({ ticket, role: "customer", textarea, outgoing, newFrom: reading?.newFrom, replyWanted: focusReply && !covered, onReplyFocused });
  const { messages, draft, state, complete, canQuote, writable, question } = thread;
  useTaken(outbox, messages.results);
  const loading = thread.loading || !reading;
  const pages = useChatPages(messages);
  const { replyTo, answer } = useSyncExternalStore(draft.subscribe, draft.getSelection);
  const given = useAnswersGiven().filter(answer => answer.ticketId === ticket._id);
  const notFixed = given.some(answer => !answer.ask && !answer.yes && answer.status === ticket.status);
  /** They answered in words while this chat was open. */
  const [answered, setAnswered] = useState(false);
  // A closed issue takes no words, and the box may have gone while it was large.
  const large = bigger && writable;

  // On a computer the box is ready for typing. On a phone that would open the keyboard over what there is to read.
  const ready = computer && !loading && writable && !covered;
  useEffect(() => {
    const focused = document.activeElement;
    if (ready && (!focused || focused === document.body || focused.id === "customer-ticket-detail")) textarea.current?.focus({ preventScroll: true });
  }, [ready]);

  const [found, setFound] = useState<Found>();
  const { word = "", id: foundId } = finding && found || {};
  // After the word is underlined, and a folded text is open.
  useEffect(() => { if (foundId) scroll.current?.showFound(foundId); }, [word, foundId]);

  const fromReplies = new Set(ticket.replyMediaKeys ?? []);
  const openingMedia = ticket.media.filter(file => !fromReplies.has(file.key));
  const quiet = complete && !messages.results.length;

  // Arrow functions: the React compiler loses a named one here.
  const send = async (args: SendArgs) => {
    setBigger(false);
    scroll.current?.toEnd();
    await thread.send(args);
  };
  /** After Send, or Try again: `arrival` tells whether the message arrived. */
  const follow = async (args: SendArgs, number: string, arrival: Promise<boolean>) => {
    const sent = await arrival;
    if (!sent) missed({ args, number });
    else {
      thread.arrived();
      if (args.answeringRequest) setAnswered(true);
    }
    return sent;
  };
  /** Words need no waiting: they stand in the chat at once, and go when they can. */
  const post = (args: SendArgs) => {
    setBigger(false);
    scroll.current?.toEnd();
    const quoted: Pick<TicketMessage, "_id" | "role" | "body" | "link" | "media"> | undefined = args.inReplyTo && messages.results.find(message => message._id === args.inReplyTo);
    const number = formatTicketNumber(ticket.ticketNumber, ticket.projectKey);
    return follow(args, number, outbox.add({ args, at: Date.now(), number, quote: quoted && quoteOf(quoted) }));
  };
  const waitsForQuestion = thread.needsAnswer && !thread.currentAnswer;
  const retry = (requestId: string) => {
    const entry = outgoing.find(item => item.args.requestId === requestId);
    if (entry) void follow(entry.args, entry.number, outbox.retry(requestId, thread.currentAnswer));
  };
  const discard = (requestId: string) => {
    const restore = outbox.discard(requestId);
    textarea.current?.focus({ preventScroll: true });
    if (restore) toast(copy.deleted, { action: { label: t("undo"), onClick: restore } });
  };

  return <>
    <div hidden={large} className={large ? undefined : "flex min-h-0 flex-1 flex-col"}>
      {loading ? <div className="flex-1 px-3 pt-3"><Loading rows={3} /></div> : <ChatScroll ref={scroll} ticketId={ticket._id} mine="customer" newFrom={reading.newFrom} shown={!large} onEnd={onSeen} entries={thread.entries} messages={messages} pages={pages}>
        <FindWord value={word}><ChatList days={thread.days} mine="customer" justSent={thread.justSent} found={foundId}
          opening={<>
            {opening}
            {openingMedia.length > 0 && <Button type="button" variant="ghost" wrap className="-ms-2 px-2" aria-label={t("detailMedia", { count: openingMedia.length })}
              onClick={() => onOpenMedia(openingMedia[0].key)}>
              <MediaThumbs media={openingMedia} />{openingMedia.length > 1 && openingMedia.length}
            </Button>}
          </>}
          onRetry={waitsForQuestion ? undefined : retry} onDiscard={discard}
          onReply={canQuote ? thread.quote : undefined} onJump={messageId => void scroll.current?.jumpTo(messageId)}
          onOpenAsk={onOpenAsk} onOpenMedia={onOpenMedia} onOpenPage={onOpenPage} onOpenEvidence={onOpenEvidence} /></FindWord>
        {quiet && ticket.status === "new" && ticket.origin === "customer" && <p className="pt-3 text-center text-xs text-muted-foreground">{copy.sentHere}</p>}
        {ticket.status === "done" && <div className="[&:not(:empty)]:pt-3"><ClosingLines ticketId={ticket._id} /></div>}
      </ChatScroll>}
    </div>
    {finding && <FindBar slot={finding.slot} messages={messages} older={pages.older} onFound={setFound} onClose={finding.onClose} fallback={null}
      texts={thread.entries.map(entry => ({ id: entry.id, text: entry.message ? wordsOf(entry.message) : ticket.description }))} />}
    <ReplyDock away={Boolean(finding) && !computer} bigger={large} onSmaller={() => setBigger(false)}>{typing => <>
      <DockQuestion ticket={ticket} typing={typing} hasWords={Boolean(state.description.trim())} onOpenAsk={onOpenAsk} onSeeChange={onSeeChange}
        written={question && answer !== null && replyTo?._id !== question._id && thread.shown.at(0)?._id !== question._id ? question.body || t("threadTeamWaits") : undefined} onWrite={thread.answer} />
      {onOpenNext && !typing && !state.description && (answered || given.length > 0) && customerTicketState(ticket) !== "your_turn"
        && <NextIssue projectId={ticket.projectId} ticketId={ticket._id} onOpen={onOpenNext} />}
      <ConnectionLine />
      <TicketReplyForm draft={draft} state={state} ticket={ticket} role="customer" writable={writable} divided={false} textarea={textarea} send={send} post={post}
        needsAnswer={thread.needsAnswer} currentAnswer={thread.currentAnswer} question={question} onAnswer={thread.answer}
        bigger={large} onBigger={setBigger} notFixed={notFixed && !thread.needsAnswer} />
    </>}</ReplyDock>
  </>;
}
