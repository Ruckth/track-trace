import { useContext, useState, useSyncExternalStore } from "react";
import type { Id } from "@convex/_generated/dataModel";
import { ReplyDrafts, type Replies } from "@/features/tickets/reply-drafts";
import { REPLIES, repliesAreOver, tabStore } from "@/lib/kept-words";

/** `id`: the request that saves these words, from the first try until it is known to have worked. */
type Words = { words: string; id?: string };

/**
 * Words of a note that is not saved yet. They have a place of their own, so they can never be read as a reply,
 * and go with the replies at sign out. Their save outlives the box that started it.
 */
class NoteDraft {
  private state: Words & { saving: boolean };
  private listeners = new Set<() => void>();

  constructor(private name: string) {
    let saved: Partial<Words> | null = null;
    // Blocked storage has nothing.
    try { saved = JSON.parse(tabStore()?.getItem(name) ?? "null") as Partial<Words> | null; } catch { /* Damaged. */ }
    this.state = { words: typeof saved?.words === "string" ? saved.words : "", id: saved?.id, saving: false };
  }

  get = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  /** Other words are another request. */
  write = (words: string) => this.set({ words, id: words.trim() === this.state.words.trim() ? this.state.id : undefined });

  async save(send: (body: string, requestId: string) => Promise<unknown>) {
    const body = this.state.words.trim();
    if (!body || this.state.saving) return;
    const id = this.state.id ?? crypto.randomUUID();
    this.set({ id, saving: true });
    try { await send(body, id); }
    catch (error) {
      this.set({ saving: false });
      throw error;
    }
    this.set({ words: "", id: undefined, saving: false });
  }

  private set(patch: Partial<Words & { saving: boolean }>) {
    this.state = { ...this.state, ...patch };
    this.keep();
    this.listeners.forEach(listener => listener());
  }
  private keep() {
    if (repliesAreOver()) return;
    const { words, id } = this.state;
    try {
      if (words) tabStore()?.setItem(this.name, JSON.stringify({ words, id }));
      else tabStore()?.removeItem(this.name);
    } catch { /* The words live as long as this page. */ }
  }
}

/** By the person's replies, which are dropped at sign out. */
const drafts = new WeakMap<Replies, Map<Id<"tickets">, NoteDraft>>();

export function useNoteDraft(ticketId: Id<"tickets">) {
  const replies = useContext(ReplyDrafts);
  if (!replies) throw new Error("TicketReplyDraftProvider is required");
  const [draft] = useState(() => {
    let mine = drafts.get(replies);
    if (!mine) drafts.set(replies, mine = new Map());
    let found = mine.get(ticketId);
    if (!found) mine.set(ticketId, found = new NoteDraft(`${REPLIES}${replies.person}.note.${ticketId}`));
    return found;
  });
  return [useSyncExternalStore(draft.subscribe, draft.get), draft] as const;
}
