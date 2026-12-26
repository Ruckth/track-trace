import { useEffect, useState, useSyncExternalStore, type RefObject } from "react";
import { useI18n } from "@/lib/i18n";
import { ticketHistoryCopy } from "@/lib/ticket-history-copy";
import type { Ticket } from "@/lib/types";
import { expectsPlainAnswer } from "../../../../shared/ticket-state";
import { isSending, useConversation, useOpenReplyRequest, useTicketProgress, type TicketMessage } from "../adapters/conversation";
import { useTicketReplyDraft, type QuotedTicketMessage } from "../reply-draft";
import { chatDays, type Entry, type Side } from "./items";
import { progressLines } from "./progress";

/** Everything a conversation shows and needs to answer in it. Staff and customers lay it out in their own way. */
export function useThread({ ticket, role, textarea, newFrom, replyWanted, onReplyFocused }: {
  ticket: Ticket; role: Side; textarea: RefObject<HTMLTextAreaElement | null>;
  /** The "New" line stands above the first message of the other side from here on. */
  newFrom?: number;
  /** Opened to answer: the cursor goes to the reply box once it is ready. */
  replyWanted?: boolean; onReplyFocused?: () => void;
}) {
  const { language } = useI18n();
  const { messages, send: sendMessage } = useConversation(ticket._id, role);
  const progress = useTicketProgress(ticket._id);
  const [justSent, setJustSent] = useState(false);
  const send = async (args: Parameters<typeof sendMessage>[0]) => {
    await sendMessage(args);
    setJustSent(true);
  };
  const draft = useTicketReplyDraft(ticket._id, ticket.projectId);
  const { owner } = draft;
  const state = useSyncExternalStore(owner.subscribe, owner.getSnapshot);
  const loading = messages.status === "LoadingFirstPage";
  const writable = ticket.status !== "done";
  const quoteUnlocked = useSyncExternalStore(draft.subscribe, draft.canQuote);
  const canQuote = writable && quoteUnlocked;
  // A question that still waits stands above the reply box, so the thread does not repeat it.
  // The questions of a plan came with its page, which is shown only here.
  const waitingAsks = new Set(ticket.openAsks?.map(ask => ask.id));
  const shown = messages.results.filter(message => !message.ask || message.link || !waitingAsks.has(message.ask.id));
  const complete = messages.status === "Exhausted";
  const needsAnswer = role === "customer" && expectsPlainAnswer(ticket);
  const hasQuestion = needsAnswer && ticket.latestReply?.awaitingCustomer === true;
  const question = useOpenReplyRequest(ticket._id, hasQuestion);
  const currentAnswer = needsAnswer && (question || !hasQuestion)
    ? { version: ticket.version, request: question?._id ?? null }
    : undefined;

  const keyWord = ticketHistoryCopy[language].key;
  const nameOf = (message: TicketMessage) => message.keyName ? `${keyWord} ${message.keyName}`
    : message.lineName !== undefined ? ["LINE", message.lineName].filter(Boolean).join(" · ") : undefined;
  const entries: Entry[] = [...shown].reverse().map(message => ({ id: message._id, role: message.role, at: message._creationTime, message, name: nameOf(message), open: isSending(message) }));
  // The text the issue began with is its first message. Staff read it above the chat.
  if (role === "customer" && complete) entries.unshift({ id: "opening", role: ticket.origin, at: ticket.createdAt });
  const lines = progress && progressLines(progress, {
    since: complete ? 0 : messages.results.at(-1)?._creationTime, confirmed: ticket.status === "done" && ticket.customerCheck === "confirmed",
  });
  const days = chatDays(entries, lines ?? [], { mine: role, newFrom });

  const replyReady = Boolean(replyWanted) && !loading && (!hasQuestion || Boolean(question));
  const answerable = Boolean(currentAnswer);
  useEffect(() => {
    if (!replyReady) return;
    // A reply being sent or retried keeps exactly what it was sent with.
    if (answerable && draft.canQuote()) draft.update({ answer: { version: ticket.version, request: question?._id ?? null }, ...(question ? { replyTo: question } : {}) });
    textarea.current?.focus();
    onReplyFocused?.();
  }, [replyReady, answerable, ticket.version, question, draft, onReplyFocused, textarea]);

  function quote(message: QuotedTicketMessage) {
    draft.update({ replyTo: message });
    textarea.current?.focus();
  }

  return {
    messages, send, draft, state, loading, complete, writable, canQuote, shown, entries, days, justSent, needsAnswer, currentAnswer, question, quote,
    /** Binds what is written to the question that is open now. */
    answer: () => {
      draft.update({ answer: currentAnswer });
      if (question) quote(question);
    },
  };
}
