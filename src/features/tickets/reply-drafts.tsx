import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Id } from "@convex/_generated/dataModel";
import type { Outbox } from "./chat/outbox";
import type { TicketReplyDraft } from "./reply-draft";
import { forgetReplies } from "@/lib/kept-words";

/** The words of one person: what is typed, by Ticket, and what is on its way. The classes behind them load with the chat. */
export type Replies = { person: string; drafts: Map<Id<"tickets">, TicketReplyDraft>; outbox?: Outbox };
export const ReplyDrafts = createContext<Replies | null>(null);

/** Bound to the keyed authenticated workspace, so drafts survive navigation and leave on sign-out. */
export function TicketReplyDraftProvider({ person, children }: { person: string; children: ReactNode }) {
  const [value] = useState<Replies>(() => ({ person, drafts: new Map() }));
  const { drafts } = value;
  const lifetime = useRef({ generation: 0 });
  // A shared shop computer: the words of whoever used this tab before are not for this person.
  useEffect(() => forgetReplies(person), [person]);
  useEffect(() => {
    const active = lifetime.current;
    const mounted = ++active.generation;
    return () => queueMicrotask(() => {
      if (mounted !== active.generation) return;
      for (const draft of drafts.values()) draft.dispose();
      drafts.clear();
      value.outbox?.dispose();
      value.outbox = undefined;
    });
  }, [drafts, value]);
  return <ReplyDrafts value={value}>{children}</ReplyDrafts>;
}

/** Staff replies that a change to their Ticket, or signing out, would stop or outrun. */
export function useHeldReplies() {
  const drafts = useContext(ReplyDrafts)?.drafts;
  return {
    sendBefore: (id: Id<"tickets">, version: number, closing: boolean) => drafts?.get(id)?.sendBefore(version, closing),
    didNotGo: (id: Id<"tickets">) => drafts?.get(id)?.didNotGo() ?? false,
    /** A reply was sent, did not arrive, and is still in its form. */
    anyUnsent: () => [...drafts?.values() ?? []].some(draft => draft.didNotGo()),
  };
}
