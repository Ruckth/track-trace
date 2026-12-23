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

/** False when the reply did not go. Otherwise how it moved its Ticket's version on, when that is known. */
export type Delivery = false | { from: number; to: number } | undefined;

export class TicketReplyDraft {
  readonly owner: DisposableTicketDraft;
  private selection: ReplySelection = { requestReply: false };
  private listeners = new Set<() => void>();
  /** A staff reply on its way out. It goes even when another Ticket is opened. */
  private held = new HeldAction();
  private failed = false;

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
  send = (deliver: () => Promise<Delivery>, hold: boolean) => {
    this.held.start(async () => {
      const sent = await deliver();
      this.failed = sent === false;
      return sent;
    });
    if (!hold) void this.held.now();
  };
  /**
   * Before a change to the Ticket: sends the held reply, or waits for the one on its way. Returns the version the
   * change should expect. That counts what the reply did itself and nothing else, so the server still refuses over
   * somebody else's change. Undefined when nothing had to go first; throws why when it did not go.
   * `closing`: the Ticket takes no reply afterwards. Any other change waits only for a question or files, which change the Ticket too.
   */
  sendBefore = async (version: number, closing: boolean) => {
    if (!this.isSending() || !(closing || this.selection.requestReply || this.owner.getSnapshot().items.length)) return undefined;
    const sent = await this.held.now() as Delivery;
    if (sent === false) throw this.owner.getSnapshot().error;
    return sent?.from === version ? sent.to : version;
  };
  /** The last one failed, and its words, files or link are still here. */
  didNotGo = () => this.failed && (this.owner.hasContent() || !!this.selection.link);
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

/** Staff replies that a change to their Ticket, or signing out, would stop or outrun. */
export function useHeldReplies() {
  const drafts = useContext(ReplyDrafts);
  return {
    sendBefore: (id: Id<"tickets">, version: number, closing: boolean) => drafts?.get(id)?.sendBefore(version, closing),
    didNotGo: (id: Id<"tickets">) => drafts?.get(id)?.didNotGo() ?? false,
    /** A reply was sent, did not arrive, and is still in its form. */
    anyUnsent: () => [...drafts?.values() ?? []].some(draft => draft.didNotGo()),
  };
}
