import { lazy, Suspense, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import { Loading } from "@/components/ui/loading";
import { Segmented } from "@/components/ui/segmented";
import { NoteBox } from "@/features/notes/note-box";
import { useNoteCopy } from "@/features/notes/note-copy";
import { useNoteLines } from "@/features/notes/use-note-lines";
import { useI18n } from "@/lib/i18n";
import type { Id } from "@convex/_generated/dataModel";
import type { Ticket } from "@/lib/types";
import type { MessageEvidenceInput } from "../../../shared/ticket-evidence";
import { ChatList } from "./chat/chat-list";
import { chatDays } from "./chat/items";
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
  /** The team note to show, when an alert opened the Ticket. */
  note?: string;
};

/** The conversation as staff read it, inside the Ticket page. Customers have chat/customer-chat.tsx. */
export function TicketConversation(props: Props) {
  if (props.ticket.lifecycle !== "active") return null;
  if (!props.ticket.hasCustomerOwner) return <NotesOnly key={props.ticket._id} {...props} />;
  return <ConversationThread key={props.ticket._id} {...props} />;
}

/** A Ticket without a customer has nobody to reply to, but the team writes notes on it too. */
function NotesOnly({ ticket, note }: Props) {
  const copy = useNoteCopy();
  const list = useRef<HTMLOListElement>(null);
  const notes = useNoteLines(ticket, [], { since: 0, target: note, list });
  return <section aria-label={copy.note} className="min-w-0 border-t pt-1">
    {notes.older && <OlderNotes />}
    <ChatList listRef={list} className="pb-2" days={chatDays([], notes.lines, { mine: "staff" })} mine="staff" onOpenMedia={noFiles} onOpenEvidence={noFiles} urlOf={noFiles} />
    <NoteBox ticketId={ticket._id} people={notes.people} />
    <Suspense><LineReads ticketId={ticket._id} /></Suspense>
  </section>;
}
const noFiles = () => undefined;

function OlderNotes() {
  return <p className="pt-2 text-xs text-muted-foreground">{useNoteCopy().older}</p>;
}

function ConversationThread({ ticket, onOpenMedia, onOpenPage, onOpenEvidence, evidenceRequest, focusReply: replyWanted, onReplyFocused, note }: Props) {
  const { t } = useI18n();
  const id = useId();
  const textarea = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLOListElement>(null);
  const thread = useThread({ ticket, role: "staff", textarea, replyWanted, onReplyFocused });
  const { messages, draft, loading, canQuote, shown, question } = thread;
  const visibleIds = new Set(shown.map(message => message._id));
  // Reply is chosen whenever a Ticket is opened. Each box keeps its own words.
  const [mode, setMode] = useState<"reply" | "note">("reply");
  const copy = useNoteCopy();
  // A reply on its way keeps its box, so that it can still be stopped, followed or tried again.
  const going = useSyncExternalStore(draft.subscribe, draft.isSending);
  const unfinished = going || Boolean(thread.state.retryLocked);
  const shownMode = unfinished ? "reply" : mode;
  const notes = useNoteLines(ticket, thread.lines ?? [], { since: thread.complete ? 0 : messages.results.at(-1)?._creationTime ?? 0, target: note, list });
  const days = chatDays(thread.entries, notes.lines, { mine: "staff" });
  // Where a name stands, newest first, so each person in LINE is asked about once.
  const named = days.flatMap(day => day.items).flatMap(item => item.kind === "message" && item.first && item.entry.message ? [item.entry.message] : []);
  const offersTeam = firstOfEach(named.reverse());

  const handledEvidence = useRef(0);
  useLayoutEffect(() => {
    if (loading || !evidenceRequest || evidenceRequest.nonce === handledEvidence.current) return;
    // The quote goes into the reply, so its box comes back first.
    if (canQuote && mode !== "reply") { setMode("reply"); return; }
    handledEvidence.current = evidenceRequest.nonce;
    if (!canQuote) return;
    draft.update({ evidence: evidenceRequest.item });
    textarea.current?.focus({ preventScroll: true });
    textarea.current?.scrollIntoView({ block: "nearest" });
  }, [evidenceRequest, canQuote, loading, draft, mode]);

  return <section aria-labelledby={id} data-chat className="min-w-0 border-t pt-1">
    <h3 id={id} className="sr-only">{t("ticketConversation")}</h3>
    {loading ? <Loading /> : <>
      {(messages.status === "CanLoadMore" || messages.status === "LoadingMore") &&
        <Button type="button" size="sm" variant="ghost" busy={messages.status === "LoadingMore"}
          onClick={() => messages.loadMore(10)}>{t("loadOlderMessages")}</Button>}
      {notes.older && <OlderNotes />}
      <ChatList listRef={list} className="pb-2" days={days} mine="staff" justSent={thread.justSent}
        onReply={canQuote ? message => { flushSync(() => setMode("reply")); thread.quote(message); } : undefined} canJump={messageId => visibleIds.has(messageId)}
        onJump={messageId => list.current?.querySelector<HTMLElement>(`[data-message-id="${CSS.escape(messageId)}"]`)?.focus()}
        onOpenMedia={onOpenMedia} onOpenPage={onOpenPage} onOpenEvidence={onOpenEvidence} urlOf={key => ticket.media.find(file => file.key === key)?.url}
        besideName={({ _id, linePerson, lineName }) => linePerson && offersTeam.has(_id) && <OurTeam person={linePerson} name={lineName ?? ""} />} />
      <Segmented label={copy.group} value={shownMode} onChange={setMode} className={days.length ? "w-full border-t pt-1" : undefined}
        options={[{ value: "reply", label: copy.reply }, { value: "note", label: copy.note, disabled: unfinished }]} />
      {shownMode === "note" ? <NoteBox ticketId={ticket._id} people={notes.people} />
        : <TicketReplyForm draft={draft} state={thread.state} ticket={ticket} role="staff" writable={thread.writable} divided={false}
          textarea={textarea} send={thread.send} needsAnswer={thread.needsAnswer} currentAnswer={thread.currentAnswer} question={question} onAnswer={thread.answer} />}
      <Suspense><LineReads ticketId={ticket._id} /></Suspense>
    </>}
  </section>;
}
