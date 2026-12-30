import { useRouterState } from "@tanstack/react-router";
import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Check } from "lucide-react";
import { toast } from "sonner";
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
import { inOneLanguage } from "../../../../shared/price-ask";
import { quoteOf, type Quotable, type SendArgs } from "../adapters/conversation";
import { myAsksInOrder } from "../customer-queue";
import type { DisposableTicketDraft } from "../draft";
import { TicketReplyForm } from "../ticket-reply-form";
import { useBackStep } from "../use-back-step";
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

/** Its code comes with the finger on the camera button. */
const ChatCamera = lazyWithPreload(() => import("./chat-camera").then(module => module.ChatCamera));
const FindBar = lazyWithPreload(() => import("./find-bar").then(module => module.FindBar));
export const preloadFind = FindBar.preload;

/** The messages of an issue, and the box to answer in below them. */
export function CustomerChat({ ticket, covered, behind, reading, onSeen, finding, opening, notesOn, onOpenMedia, onOpenPage, onOpenEvidence, onOpenAsk, onOpenNext, onSeeChange, focusReply, onReplyFocused }: {
  ticket: Ticket;
  /** Something lies over the chat. */
  covered: boolean;
  /** A page or a form of its own lies over the whole issue. */
  behind: boolean;
  /** What was unread on opening. The chat waits for it, because it opens there. */
  reading: { newFrom?: number } | undefined;
  /** Whether the newest message is on the screen. */
  onSeen: (seen: boolean) => void;
  /** Somebody looks for a word. Its field stands in `slot`, the bar above. */
  finding?: { slot: Element; onClose: () => void };
  /** The words the issue began with. */
  opening: ReactNode;
  notesOn: (key: string) => number;
  onOpenMedia: (key: string) => void; onOpenPage?: (pageId: Id<"ticketPages">) => void; onOpenEvidence: (evidence: AvailableMessageEvidence) => void;
  onOpenAsk?: (askId: string) => void; onSeeChange?: () => void;
  /** Goes on to another issue, at its question when it has one. */
  onOpenNext?: (ticketId: Id<"tickets">, askId?: string) => void;
  focusReply?: boolean; onReplyFocused?: () => void;
}) {
  const { t, language } = useI18n();
  const copy = useChatCopy();
  const computer = useMediaQuery(COMPUTER);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const scroll = useRef<ChatScrollHandle>(null);
  const [bigger, setBigger] = useState(false);
  const [typing, setTyping] = useState(false);
  const [camera, setCamera] = useState<"full" | "small">();
  const [atEnd, setAtEnd] = useState(false);
  const photoOpen = useRouterState({ select: state => state.location.state.workspaceLayer === "draftPhoto" });
  // Behind the full camera or a photo nobody reads the messages.
  const seen = atEnd && camera !== "full" && !photoOpen;
  useEffect(() => { onSeen(seen); }, [seen, onSeen]);
  const outbox = useOutbox(), outgoing = useOutgoing(outbox, ticket._id);
  const missed = useMissedFailure(outbox);
  const thread = useThread({ ticket, role: "customer", textarea, outgoing, newFrom: reading?.newFrom, replyWanted: focusReply && !covered, onReplyFocused });
  // Taken out by name: a call on `thread` itself would tie the callbacks below to every letter typed, and draw every message again.
  const { messages, draft, state, complete, canQuote, writable, question, arrived, send: sendNow } = thread;
  useTaken(outbox, messages.results);
  const loading = thread.loading || !reading;
  const pages = useChatPages(messages);
  const { replyTo, answer, link } = useSyncExternalStore(draft.subscribe, draft.getSelection);
  const given = useAnswersGiven().filter(answer => answer.ticketId === ticket._id);
  const notFixed = given.some(answer => !answer.ask && !answer.yes && answer.status === ticket.status);
  /** They answered in words while this chat was open. */
  const [answered, setAnswered] = useState(false);
  // A closed issue takes no words, and the box may have gone while it was large.
  const large = bigger && writable;
  if (camera && !writable) setCamera(undefined);

  // On a computer the box is ready for typing. On a phone that would open the keyboard over what there is to read.
  const ready = computer && !loading && writable && !covered;
  useEffect(() => {
    const focused = document.activeElement;
    if (ready && (!focused || focused === document.body || focused.id === "customer-ticket-detail")) textarea.current?.focus({ preventScroll: true });
  }, [ready]);

  const [found, setFound] = useState<Found>();
  // A new search begins with nothing found.
  if (!finding && found) setFound(undefined);
  const { word = "", id: foundId } = finding && found || {};
  // After the word is underlined, and a folded text is open.
  useEffect(() => { if (foundId) scroll.current?.showFound(foundId); }, [word, foundId]);

  const fromReplies = new Set(ticket.replyMediaKeys ?? []);
  const openingMedia = ticket.media.filter(file => !fromReplies.has(file.key));
  const quiet = complete && !messages.results.length && !outgoing.length;

  // Arrow functions: the React compiler loses a named one here.
  const send = async (args: SendArgs) => {
    setBigger(false);
    setCamera(undefined);
    scroll.current?.toEnd();
    await sendNow(args);
  };
  /** After Send, or Try again: `arrival` tells whether the message arrived. */
  const follow = async (args: SendArgs, number: string, arrival: ReturnType<typeof outbox.arrival>) => {
    const sent = await arrival;
    if (sent === false) missed({ args, number });
    else if (sent) {
      arrived();
      if (args.answeringRequest) setAnswered(true);
    }
    return sent === true;
  };
  /** Nobody waits: the message stands in the chat at once, with its photos, and goes when it can. */
  const post = (args: SendArgs, upload?: DisposableTicketDraft) => {
    setBigger(false);
    setCamera(undefined);
    scroll.current?.toEnd();
    const quoted: Quotable | undefined = args.inReplyTo && messages.results.find(message => message._id === args.inReplyTo);
    const number = formatTicketNumber(ticket.ticketNumber, ticket.projectKey);
    return follow(args, number, outbox.add({ args, upload, at: Date.now(), number, quote: quoted && quoteOf(quoted) }));
  };
  const waitsForQuestion = thread.needsAnswer && !thread.currentAnswer;
  const retry = (requestId: string) => {
    const entry = outgoing.find(item => item.args.requestId === requestId);
    if (entry) void follow(entry.args, entry.number, outbox.retry(requestId, thread.currentAnswer));
  };
  const discard = (requestId: string) => {
    const gone = outbox.discard(requestId);
    textarea.current?.focus({ preventScroll: true });
    if (gone) toast(copy.deleted, { action: { label: t("undo"), onClick: gone.restore }, onAutoClose: gone.forget, onDismiss: gone.forget });
  };
  const cancel = (requestId: string) => {
    outbox.takeBack(requestId, ({ args, quote, upload }) => {
      if (!draft.owner.merge(upload)) return false;
      const now = draft.getSelection();
      draft.update({ replyTo: now.replyTo ?? (quote && { _id: quote.id, body: quote.body, link: quote.link }), evidence: now.evidence ?? args.evidence, link: now.link ?? args.link });
      return true;
    });
    textarea.current?.focus({ preventScroll: true });
  };
  /** Files that are not on the issue yet count, too: it takes no more than ten photos. */
  const onTheWay = outgoing.flatMap(entry => entry.upload?.getSnapshot().items ?? []);

  /** What to take a photo of: the message being answered, the open question, or what the team said last. */
  const newest = thread.shown.at(0);
  const request = replyTo?.body || (onOpenAsk && inOneLanguage(myAsksInOrder(ticket.openAsks).at(0)?.title ?? "", language)) || question?.body || (newest?.role === "staff" ? newest.body : undefined);
  /** Where the focus goes once the camera has gone: with photos to Send, else to the button that opened it. */
  const afterCamera = useRef<string>(undefined);
  const closeCamera = (toSend: boolean) => {
    afterCamera.current = toSend ? "button[type=submit]" : "[data-camera-button]";
    setCamera(undefined);
  };
  useEffect(() => {
    if (camera || !afterCamera.current) return;
    textarea.current?.form?.querySelector<HTMLElement>(afterCamera.current)?.focus({ preventScroll: true });
    afterCamera.current = undefined;
  }, [camera]);
  /** As with words and chosen files, a question that comes later does not take the first photo as its answer. */
  const addPhotos = (files: File[]) => {
    if (!state.description.trim() && !link && !state.items.length) draft.update({ answer: thread.currentAnswer ?? (thread.needsAnswer ? undefined : null) });
    draft.owner.addFiles(files);
    draft.owner.setError(null);
    draft.update({ lostFiles: undefined });
  };
  /** The files of the reply when the camera opened. */
  const itemsBefore = useRef(0);
  useBackStep("camera", camera === "full", () => closeCamera(state.items.length > itemsBefore.current));

  return <>
    {camera && writable && <ChatCamera ticket={ticket} onTheWay={onTheWay} items={state.items} request={request} resting={typing || covered || behind || photoOpen} textarea={textarea}
      small={camera === "small"} onSmall={small => setCamera(small ? "small" : "full")}
      onAdd={addPhotos}
      onRemove={draft.owner.remove} onClose={closeCamera} fallback={null} />}
    <div hidden={large} className={large ? undefined : "flex min-h-0 flex-1 flex-col"}>
      {loading ? <div className="flex-1 px-3 pt-3"><Loading rows={3} /></div> : <ChatScroll ref={scroll} ticketId={ticket._id} mine="customer" newFrom={reading.newFrom} shown={!large} onEnd={setAtEnd} entries={thread.entries} asked={thread.asked} messages={messages} pages={pages}>
        <FindWord value={word}><ChatList days={thread.days} mine="customer" justSent={thread.justSent} found={foundId}
          opening={opening} openingFiles={openingMedia} notesOn={notesOn}
          onRetry={waitsForQuestion ? undefined : retry} onDiscard={discard} onCancel={cancel}
          onReply={canQuote ? thread.quote : undefined} onJump={messageId => void scroll.current?.jumpTo(messageId)}
          onOpenAsk={onOpenAsk} onOpenMedia={onOpenMedia} onOpenPage={onOpenPage} onOpenEvidence={onOpenEvidence} urlOf={key => ticket.media.find(file => file.key === key)?.url} /></FindWord>
        {quiet && ticket.status === "new" && ticket.origin === "customer" && <p className="flex items-center justify-center gap-1.5 pt-3 text-sm"><Check aria-hidden className="size-4 text-tone-emerald" />{copy.sentHere}</p>}
        {ticket.status === "done" && <div className="[&:not(:empty)]:pt-3"><ClosingLines ticketId={ticket._id} /></div>}
      </ChatScroll>}
    </div>
    {finding && <FindBar slot={finding.slot} messages={messages} older={pages.older} onFound={setFound} onClose={finding.onClose} fallback={null}
      texts={thread.entries.map(entry => ({ id: entry.id, text: entry.message ? wordsOf(entry.message) : ticket.description }))} />}
    <ReplyDock away={Boolean(finding) && !computer} bigger={large} onSmaller={() => setBigger(false)} onTyping={setTyping}>{typing => <>
      <DockQuestion ticket={ticket} typing={typing} hasWords={Boolean(state.description.trim())} onOpenAsk={onOpenAsk} onSeeChange={onSeeChange}
        written={question && answer !== null && replyTo?._id !== question._id && thread.shown.at(0)?._id !== question._id ? question.body || t("threadTeamWaits") : undefined} onWrite={thread.answer} />
      {onOpenNext && !typing && !state.description && (answered || given.length > 0) && customerTicketState(ticket) !== "your_turn"
        && <NextIssue projectId={ticket.projectId} ticketId={ticket._id} onOpen={onOpenNext} />}
      <ConnectionLine />
      <TicketReplyForm draft={draft} state={state} ticket={ticket} role="customer" writable={writable} divided={false} textarea={textarea} send={send} post={post} onTheWay={onTheWay}
        needsAnswer={thread.needsAnswer} currentAnswer={thread.currentAnswer} question={question} onAnswer={thread.answer}
        typing={typing} camera={ChatCamera} onCamera={computer || camera ? undefined : () => { itemsBefore.current = state.items.length; setBigger(false); setCamera("full"); }}
        bigger={large} onBigger={setBigger} notFixed={notFixed && !thread.needsAnswer} />
    </>}</ReplyDock>
  </>;
}
