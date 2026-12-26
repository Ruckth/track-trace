import { errorCode } from "../../../../shared/errors";
import { definitiveUploadRejection, reconcileUploadWrite } from "../../../../shared/upload-receipt";
import { tabStore, type Store } from "@/lib/kept-words";
import type { MessageQuote, SendArgs } from "../adapters/conversation";
import type { TicketAnswer } from "../reply-draft";
import { loadOutgoing, saveOutgoing } from "../saved-replies";

/** A customer's message that has not arrived yet. */
export type Outgoing = {
  /** What the first try sends. A second try after an unknown outcome sends exactly this again, so it arrives once. */
  args: SendArgs;
  at: number;
  /** The number of the issue, for a notice while another one is open. */
  number: string;
  quote?: MessageQuote;
  /** `sending`: the chat has it among its messages now. */
  state: "waiting" | "sending" | "failed";
  error?: string;
  /** The server said no, so nothing was saved and a new try may answer the question open now. */
  refused?: true;
};

/**
 * The messages of one person on their way, for all issues. They stand in the chat from Send on, go one after another
 * within an issue, and go on after a reload or a time without connection.
 */
export class Outbox {
  private entries: readonly Outgoing[];
  private listeners = new Set<() => void>();
  private arrivals = new Map<string, { promise: Promise<boolean>; resolve: (arrived: boolean) => void }>();
  private open = new Map<string, number>();
  /** Issues with a message on its way. */
  private busy = new Set<string>();
  private over = false;

  constructor(private person: string, private send: (args: SendArgs) => Promise<unknown>, private store: Store | undefined = tabStore()) {
    // Whether one that was on its way arrived is not known. The same request again tells.
    this.entries = loadOutgoing(person, store).map(entry => entry.state === "sending" ? { ...entry, state: "waiting" } : entry);
    // After the first drawing, so nothing that is drawn changes meanwhile.
    setTimeout(() => { for (const { args } of this.entries) this.next(args.id); });
  }

  getSnapshot = () => this.entries;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  /** Resolves when it arrived, or with false when it did not and somebody has to decide. */
  arrival = (requestId: string) => {
    const known = this.arrivals.get(requestId);
    if (known) return known.promise;
    let resolve = (_arrived: boolean) => {};
    const promise = new Promise<boolean>(done => { resolve = done; });
    this.arrivals.set(requestId, { promise, resolve });
    return promise;
  };

  add = (entry: Omit<Outgoing, "state">) => {
    this.set([...this.entries, { ...entry, state: "waiting" }]);
    return this.go(entry.args);
  };

  /** `answer` is what the team waits for now, or nothing for an ordinary message. */
  retry = (requestId: string, answer?: TicketAnswer) => {
    const entry = this.find(requestId);
    if (entry?.state !== "failed") return Promise.resolve(false);
    const { answeringRequest: _, answerRequest: _before, expectedVersion, ...rest } = entry.args;
    const args: SendArgs = !entry.refused ? entry.args
      : { ...rest, answeringRequest: Boolean(answer), expectedVersion: answer?.version ?? expectedVersion, ...(answer ? { answerRequest: answer.request } : {}) };
    this.change(requestId, { args, state: "waiting", error: undefined, refused: undefined });
    return this.go(args);
  };

  /** Returns how to bring it back. */
  discard = (requestId: string) => {
    const entry = this.find(requestId);
    if (entry?.state !== "failed") return undefined;
    const place = this.entries.indexOf(entry);
    this.set(this.entries.filter(item => item !== entry));
    return () => { if (!this.find(requestId)) this.set([...this.entries.slice(0, place), entry, ...this.entries.slice(place)]); };
  };

  /** The chat shows it among its messages, so it is not drawn from here any more. */
  taken = (requestId: string) => {
    if (this.find(requestId)?.state === "waiting") this.change(requestId, { state: "sending" });
  };

  /** The chat of this issue is on the screen and says itself what did not go. */
  watch = (ticketId: string) => {
    this.open.set(ticketId, (this.open.get(ticketId) ?? 0) + 1);
    return () => { this.open.set(ticketId, this.open.get(ticketId)! - 1); };
  };
  isWatched = (ticketId: string) => Boolean(this.open.get(ticketId));

  /** The words stay kept for the same person. */
  dispose = () => {
    this.over = true;
    this.listeners.clear();
  };

  private find(requestId: string) { return this.entries.find(entry => entry.args.requestId === requestId); }
  private change(requestId: string, change: Partial<Outgoing>) {
    this.set(this.entries.map(entry => entry.args.requestId === requestId ? { ...entry, ...change } : entry));
  }
  private set(entries: readonly Outgoing[]) {
    if (this.over) return;
    this.entries = entries;
    saveOutgoing(this.person, entries, this.store);
    this.listeners.forEach(listener => listener());
  }

  private go(args: SendArgs) {
    const arrival = this.arrival(args.requestId);
    this.next(args.id);
    return arrival;
  }

  private next(ticketId: string) {
    const first = this.entries.find(entry => entry.args.id === ticketId && entry.state === "waiting");
    if (first && !this.over && !this.busy.has(ticketId)) void this.deliver(first.args);
  }

  private async deliver(args: SendArgs) {
    const { requestId, id } = args;
    this.busy.add(id);
    let arrived = false;
    try {
      await reconcileUploadWrite(() => this.send(args));
      arrived = true;
      this.set(this.entries.filter(entry => entry.args.requestId !== requestId));
    } catch (error) {
      this.change(requestId, { state: "failed", error: errorCode(error) ?? "UNKNOWN_OUTCOME", ...(definitiveUploadRejection(error) ? { refused: true } : {}) });
    }
    this.busy.delete(id);
    this.arrivals.get(requestId)?.resolve(arrived);
    this.arrivals.delete(requestId);
    this.next(id);
  }
}
