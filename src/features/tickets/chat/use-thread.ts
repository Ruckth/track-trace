import { useEffect, useState, useSyncExternalStore, type RefObject } from "react";
import { useI18n } from "@/lib/i18n";
import { ticketHistoryCopy } from "@/lib/ticket-history-copy";
import { pendingMediaForViewer } from "@/lib/pending-annotations";
import type { MediaItem, Ticket } from "@/lib/types";
import { expectsPlainAnswer } from "../../../../shared/ticket-state";
import { isSending, messagesOf, requestOf, useConversation, useOpenReplyRequest, useTicketProgress, type TicketMessage } from "../adapters/conversation";
import { useTicketReplyDraft, type QuotedTicketMessage } from "../reply-draft";
import { chatDays, type Entry, type Side } from "./items";
import type { Outgoing } from "./outbox";
import { progressLines } from "./progress";

const NONE_ON_THE_WAY: Outgoing[] = [];

/** Its files, from this device or, once they are stored, under their keys. */
function outgoingMedia({ upload, sent }: Outgoing): MediaItem[] {
  const files = pendingMediaForViewer(upload?.getSnapshot().items ?? []);
  // After a reload only the keys are left, so a grey square stands for each.
  return sent?.media?.map(({ key }, index) => ({ ...files[index] ?? { name: "", size: 0, type: "image/jpeg", url: "" }, key })) ?? files;
}
/** The server sends the saved message a moment before it says that sending worked. */
const hasArrived = ({ sent }: Outgoing, shown: TicketMessage[]) => {
  const key = sent?.media?.at(0)?.key;
  return key !== undefined && shown.some(message => message.media.some(file => file.key === key));
};

/**
 * What the chat shows, in order. It stands outside the hook so that the compiler keeps the result
 * while somebody types: built inside, every letter made new lists and drew every message again.
 */
export function threadOf({ ticket, role, words, other, results, complete, outgoing, progress, newFrom }: {
  ticket: Ticket; role: Side; words: { key: string; team: string };
  /** For somebody without a name. */
  other: string; results: TicketMessage[];
  complete: boolean; outgoing: Outgoing[]; progress: ReturnType<typeof useTicketProgress>; newFrom?: number;
}) {
  // A question that still waits stands above the reply box, so the thread does not repeat it.
  // The questions of a plan came with its page, which is shown only here.
  const waiting = new Set(ticket.openAsks?.map(ask => ask.id));
  const shown = results.filter(message => !message.ask || message.link || !waiting.has(message.ask.id));
  const nameOf = ({ by, keyName, lineName, lineTeam }: TicketMessage) => by !== undefined ? by || other : keyName ? `${words.key} ${keyName}`
    : lineName !== undefined ? ["LINE", lineName, lineTeam && words.team].filter(Boolean).join(" · ") : undefined;
  const entryOf = (message: TicketMessage): Entry => ({
    id: message._id, role: message.role, at: message._creationTime, message, name: nameOf(message), ...(isSending(message) ? { open: true, request: requestOf(message) } : {}),
  });
  const entries = [...shown].reverse().map(entryOf);
  const known = new Set(entries.map(entry => entry.id));
  for (const entry of outgoing) if (entry.state !== "sending" && !hasArrived(entry, shown)) for (const message of messagesOf(entry.args, entry.at, entry.quote, outgoingMedia(entry))) {
    if (!known.has(message._id)) entries.push({ ...entryOf(message), ...(entry.state === "failed" ? { failed: entry } : { upload: entry.upload, again: Boolean(entry.sent) }) });
  }
  // The text the issue began with is its first message. Staff read it above the chat.
  if (role === "customer" && complete) entries.unshift({ id: "opening", role: ticket.origin, at: ticket.createdAt, name: ticket.sentBy === "" ? other : ticket.sentBy });
  const lines = progress && progressLines(progress, {
    since: complete ? 0 : results.at(-1)?._creationTime, confirmed: ticket.status === "done" && ticket.customerCheck === "confirmed", declined: ticket.declined,
  });
  const days = chatDays(entries, lines ?? [], { mine: role, newFrom });
  /** A waiting question is read aloud when it comes, as a message is. */
  return { shown, asked: results.find(message => message.ask && !shown.includes(message)), entries, days, lines };
}

/** Everything a conversation shows and needs to answer in it. Staff and customers lay it out in their own way. */
export function useThread({ ticket, role, textarea, outgoing = NONE_ON_THE_WAY, newFrom, replyWanted, onReplyFocused }: {
  ticket: Ticket; role: Side; textarea: RefObject<HTMLTextAreaElement | null>;
  /** Written here and not arrived yet. */
  outgoing?: Outgoing[];
  /** The "New" line stands above the first message of the other side from here on. */
  newFrom?: number;
  /** Opened to answer: the cursor goes to the reply box once it is ready. */
  replyWanted?: boolean; onReplyFocused?: () => void;
}) {
  const { language, t } = useI18n();
  const { messages, send: sendMessage } = useConversation(ticket._id);
  const progress = useTicketProgress(ticket._id);
  const [justSent, setJustSent] = useState(false);
  const arrived = () => setJustSent(true);
  const send = async (args: Parameters<typeof sendMessage>[0]) => {
    await sendMessage(args);
    arrived();
  };
  const draft = useTicketReplyDraft(ticket._id, ticket.projectId);
  const { owner } = draft;
  const state = useSyncExternalStore(owner.subscribe, owner.getSnapshot);
  const loading = messages.status === "LoadingFirstPage";
  const writable = ticket.status !== "done";
  const quoteUnlocked = useSyncExternalStore(draft.subscribe, draft.canQuote);
  const canQuote = writable && quoteUnlocked;
  const complete = messages.status === "Exhausted";
  // What is on its way answers the question already, so the next words are an ordinary message.
  // Photos take longer, and words that arrive before them are the answer.
  const answering = outgoing.some(entry => entry.state !== "failed" && entry.args.answeringRequest && !entry.upload);
  const needsAnswer = role === "customer" && !answering && expectsPlainAnswer(ticket);
  const hasQuestion = needsAnswer && ticket.latestReply?.awaitingCustomer === true;
  const question = useOpenReplyRequest(ticket._id, hasQuestion);
  const currentAnswer = needsAnswer && (question || !hasQuestion)
    ? { version: ticket.version, request: question?._id ?? null }
    : undefined;

  const words = ticketHistoryCopy[language];
  const { shown, asked, entries, days, lines } = threadOf({ ticket, role, words, other: t("threadOther"), results: messages.results, complete, outgoing, progress, newFrom });

  const replyReady = Boolean(replyWanted) && !loading && (!hasQuestion || Boolean(question));
  const answerable = Boolean(currentAnswer);
  // A question right above the box needs no quote; one further up does.
  const farQuestion = question && shown.at(0)?._id !== question._id ? question : undefined;
  useEffect(() => {
    if (!replyReady) return;
    // A reply being sent or retried keeps exactly what it was sent with.
    if (answerable && draft.canQuote()) draft.update({ answer: { version: ticket.version, request: question?._id ?? null }, ...(farQuestion && !draft.getSelection().replyTo ? { replyTo: farQuestion } : {}) });
    textarea.current?.focus({ preventScroll: true });
    onReplyFocused?.();
  }, [replyReady, answerable, ticket.version, question, farQuestion, draft, onReplyFocused, textarea]);

  function quote(message: QuotedTicketMessage) {
    draft.update({ replyTo: message });
    textarea.current?.focus({ preventScroll: true });
  }

  return {
    messages, send, draft, state, loading, complete, writable, canQuote, shown, asked, entries, days, lines, justSent, arrived, needsAnswer, currentAnswer, question, quote,
    /** Binds what is written to the question that is open now. */
    answer: () => {
      draft.update({ answer: currentAnswer });
      if (question) quote(question);
    },
  };
}
