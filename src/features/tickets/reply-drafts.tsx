import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import type { Id } from "@convex/_generated/dataModel";
import type { MessageEvidenceInput } from "../../../shared/ticket-evidence";
import type { TicketMessage } from "./adapters/conversation";
import { HeldAction } from "@/lib/held-action";
import { DisposableTicketDraft } from "./draft";

export type ReplyLink = { kind: "external"; url: string } | { kind: "page"; pageId: Id<"ticketPages"> };
export type QuotedTicketMessage = Pick<TicketMessage, "_id" | "body" | "link">;

export type TicketAnswer = { version: number; request: Id<"ticketMessages"> | null };

type ReplySelection = {
  replyTo?: QuotedTicketMessage;
  evidence?: MessageEvidenceInput;
  link?: ReplyLink;
  requestReply: boolean;
  /** Staff ask for the answer as two buttons instead of written words. */
  yesNo?: boolean;
  // null binds a draft to ordinary conversation even if a new question arrives.
  answer?: TicketAnswer | null;
  submittedAnswer?: TicketAnswer;
};

export class TicketReplyDraft {
  readonly owner: DisposableTicketDraft;
  private selection: ReplySelection = { requestReply: false };
  private listeners = new Set<() => void>();
  /** A staff reply on its way out. It goes even when another Ticket is opened. */
  private held = new HeldAction();

  constructor(projectId: Id<"projects">) {
    this.owner = new DisposableTicketDraft(projectId);
    this.owner.subscribe(() => this.emit());
    this.held.subscribe(() => this.emit());
  }

  getSelection = () => this.selection;

  canQuote = () => {
    const { retryLocked } = this.owner.getSnapshot();
    return !this.owner.isSubmitting() && !retryLocked && !this.held.getUntil();
  };

  /** When a held reply goes, or undefined. */
  getSendAt = () => this.held.getUntil();
  /** From Send until the server has it, files included. */
  isSending = this.held.isActive;
  /** `deliver` resolves false when the reply did not go. */
  send = (deliver: () => Promise<boolean>, hold: boolean) => {
    this.held.start(deliver);
    if (!hold) void this.held.now();
  };
  dontSend = () => this.held.stop();
  sendNow = () => this.held.now();
  dispose = () => { this.held.stop(); this.owner.dispose(); };

  private emit() { this.listeners.forEach(listener => listener()); }

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  update = (selection: Partial<ReplySelection>) => {
    this.selection = { ...this.selection, ...selection };
    this.emit();
  };

  clear = () => this.update({ replyTo: undefined, evidence: undefined, link: undefined, requestReply: false, yesNo: undefined, answer: undefined, submittedAnswer: undefined });
}

const ReplyDrafts = createContext<Map<Id<"tickets">, TicketReplyDraft> | null>(null);

/** Bound to the keyed authenticated workspace, so drafts survive navigation and leave on sign-out. */
export function TicketReplyDraftProvider({ children }: { children: ReactNode }) {
  const [drafts] = useState(() => new Map<Id<"tickets">, TicketReplyDraft>());
  const lifetime = useRef({ generation: 0 });
  useEffect(() => {
    const active = lifetime.current;
    const mounted = ++active.generation;
    return () => queueMicrotask(() => {
      if (mounted !== active.generation) return;
      for (const draft of drafts.values()) draft.dispose();
      drafts.clear();
    });
  }, [drafts]);
  return <ReplyDrafts value={drafts}>{children}</ReplyDrafts>;
}

export function useTicketReplyDraft(id: Id<"tickets">, projectId: Id<"projects">) {
  const drafts = useContext(ReplyDrafts);
  if (!drafts) throw new Error("TicketReplyDraftProvider is required");
  const [draft] = useState(() => {
    const existing = drafts.get(id);
    if (existing) return existing;
    const created = new TicketReplyDraft(projectId);
    drafts.set(id, created);
    return created;
  });
  return draft;
}

/**
 * Sends replies still being held and waits for those on their way, before a change that would stop or
 * outrun them. True when there was one; throws why when one did not go, so the change can wait for it.
 */
export function useSendHeldReplies() {
  const drafts = useContext(ReplyDrafts);
  return async (id?: Id<"tickets">) => {
    const sending = [...drafts ?? []].filter(([ticketId, draft]) => (!id || ticketId === id) && draft.isSending()).map(([, draft]) => draft);
    const sent = await Promise.all(sending.map(draft => draft.sendNow()));
    const stuck = sending.find((_, index) => sent[index] === false);
    if (stuck) throw stuck.owner.getSnapshot().error;
    return sending.length > 0;
  };
}
