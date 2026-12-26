import { useContext, useState } from "react";
import type { Id } from "@convex/_generated/dataModel";
import type { MessageEvidenceInput } from "../../../shared/ticket-evidence";
import type { TicketMessage } from "./adapters/conversation";
import { HeldAction } from "@/lib/held-action";
import { DisposableTicketDraft } from "./draft";
import { ReplyDrafts } from "./reply-drafts";
import { repliesAreOver } from "@/lib/kept-words";
import { loadReply, saveReply, type SavedReply } from "./saved-replies";

export type ReplyLink = { kind: "external"; url: string } | { kind: "page"; pageId: Id<"ticketPages"> };
export type QuotedTicketMessage = Pick<TicketMessage, "_id" | "body" | "link">;

export type TicketAnswer = { version: number; request: Id<"ticketMessages"> | null };

export type ReplySelection = {
  replyTo?: QuotedTicketMessage;
  evidence?: MessageEvidenceInput;
  link?: ReplyLink;
  requestReply: boolean;
  /** Staff ask for the answer as two buttons instead of written words. */
  yesNo?: boolean;
  // null binds a draft to ordinary conversation even if a new question arrives.
  answer?: TicketAnswer | null;
  submittedAnswer?: TicketAnswer;
  /** Files that were here before a reload. */
  lostFiles?: number;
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
  private asksToStay = false;

  /** `save` keeps the words where a reload finds them, and `saved` is what the last page left there. */
  constructor(projectId: Id<"projects">, saved?: SavedReply, private save: (reply: SavedReply | undefined) => void = () => {}) {
    this.owner = new DisposableTicketDraft(projectId);
    if (saved) {
      this.owner.restore(saved.text, saved.requestId);
      this.selection = { ...saved.selection, lostFiles: saved.files || undefined };
    }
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
  dispose = () => {
    // What was typed stays saved for the same person.
    this.save = () => {};
    this.held.stop();
    this.owner.dispose();
    this.askToStay(false);
  };

  private emit() {
    this.save(this.kept());
    this.askToStay(this.owner.getSnapshot().items.length > 0);
    this.listeners.forEach(listener => listener());
  }

  private kept(): SavedReply | undefined {
    const { description: text, items, idempotencyKey, retryLocked } = this.owner.getSnapshot();
    const { lostFiles = 0, ...selection } = this.selection;
    const files = items.length || lostFiles;
    if (!text && !selection.link && !files) return undefined;
    // Without its files a second try would be another request.
    const requestId = !items.length && (retryLocked || this.owner.isSubmitting()) ? idempotencyKey : undefined;
    return { projectId: this.owner.projectId, text, selection, files, requestId };
  }

  /** A reload keeps words but not files, so a computer asks first. */
  private askToStay(on: boolean) {
    if (on === this.asksToStay) return;
    this.asksToStay = on;
    globalThis.window?.[on ? "addEventListener" : "removeEventListener"]("beforeunload", this.warn);
  }
  private warn = (event: Event) => { if (!repliesAreOver()) event.preventDefault(); };

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  update = (selection: Partial<ReplySelection>) => {
    this.selection = { ...this.selection, ...selection };
    this.emit();
  };

  clear = () => this.update({ replyTo: undefined, evidence: undefined, link: undefined, requestReply: false, yesNo: undefined, answer: undefined, submittedAnswer: undefined, lostFiles: undefined });
}

export function useTicketReplyDraft(id: Id<"tickets">, projectId: Id<"projects">) {
  const replies = useContext(ReplyDrafts);
  if (!replies) throw new Error("TicketReplyDraftProvider is required");
  const [draft] = useState(() => {
    const { person, drafts } = replies;
    const existing = drafts.get(id);
    if (existing) return existing;
    const created = new TicketReplyDraft(projectId, loadReply(person, id), reply => saveReply(person, id, reply));
    drafts.set(id, created);
    return created;
  });
  return draft;
}

