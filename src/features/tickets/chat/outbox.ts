import { errorCode } from "../../../../shared/errors";
import { definitiveUploadRejection, reconcileUploadWrite } from "../../../../shared/upload-receipt";
import { AskToStay } from "@/lib/ask-to-stay";
import { tabStore, type Store } from "@/lib/kept-words";
import { forgetLocalCopies } from "@/lib/local-copies";
import type { MessageQuote, SendArgs } from "../adapters/conversation";
import { deliverReply, type SendWays } from "../deliver-reply";
import type { DisposableTicketDraft } from "../draft";
import type { TicketAnswer } from "../reply-draft";
import { loadOutgoing, returnUnsent, saveOutgoing } from "../saved-replies";

/** A customer's message that has not arrived yet. */
export type Outgoing = {
  /** What was written. Its `requestId` names the message here. */
  args: SendArgs;
  /** What the first try sent, when that is more than `args`: the files are stored and have their keys. */
  sent?: SendArgs;
  /** Photos and videos with their notes, while they are only on this device. */
  upload?: DisposableTicketDraft;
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

/** `undefined`: it went back to the box. */
type Arrived = boolean | undefined;

/** The same message for what the team waits for now, or as an ordinary one. */
function answering({ answeringRequest: _, answerRequest: _before, ...args }: SendArgs, answer: TicketAnswer | undefined): SendArgs {
  return answer ? { ...args, answeringRequest: true, answerRequest: answer.request, expectedVersion: answer.version } : { ...args, answeringRequest: false };
}

/**
 * The messages of one person on their way, for all issues. They stand in the chat from Send on and go on when the chat
 * is closed. Words go one after another within an issue, also after a reload or a time without connection. Messages with
 * photos upload one at a time, and words never wait for them.
 */
export class Outbox {
  private entries: readonly Outgoing[];
  private listeners = new Set<() => void>();
  private arrivals = new Map<string, { promise: Promise<Arrived>; resolve: (arrived: Arrived) => void }>();
  private open = new Map<string, number>();
  /** Issues with words on their way. */
  private busy = new Set<string>();
  private uploading = false;
  private asks = new AskToStay();
  private over = false;

  constructor(private person: string, private ways: SendWays, private store: Store | undefined = tabStore()) {
    returnUnsent(person, store);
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
    let resolve = (_arrived: Arrived) => {};
    const promise = new Promise<Arrived>(done => { resolve = done; });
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
    if (entry?.state !== "failed") return Promise.resolve<Arrived>(false);
    const { args, sent } = entry;
    this.change(requestId, {
      state: "waiting", error: undefined, refused: undefined,
      // Files that are still here upload again and get new keys.
      ...(entry.refused ? { args: answering(args, answer), sent: entry.upload || !sent ? undefined : answering(sent, answer) } : {}),
    });
    return this.go(args);
  };

  /** Returns how to bring it back, and how to free its photos for good. */
  discard = (requestId: string) => {
    const entry = this.find(requestId);
    if (entry?.state !== "failed") return undefined;
    const place = this.entries.indexOf(entry);
    let gone = true;
    this.set(this.entries.filter(item => item !== entry));
    return {
      restore: () => {
        if (!gone) return;
        gone = false;
        this.set([...this.entries.slice(0, place), entry, ...this.entries.slice(place)]);
      },
      forget: () => { if (gone) { gone = false; entry.upload?.dispose(); } },
    };
  };

  /** Cancel, while its photos upload: `take` puts everything back into the box and says whether it could. */
  takeBack = (requestId: string, take: (entry: Outgoing & { upload: DisposableTicketDraft }) => boolean) => {
    const entry = this.find(requestId), { upload } = entry ?? {};
    // From here on the message may be saved already. So may one that is tried again because nobody knows whether it arrived.
    if (!entry || !upload || entry.state === "failed" || entry.sent || upload.getSnapshot().stage === "saving") return;
    if (!take({ ...entry, upload })) return;
    this.set(this.entries.filter(item => item !== entry));
    this.settle(requestId, undefined);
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
    this.asks.set(false);
    for (const { upload } of this.entries) upload?.dispose();
    forgetLocalCopies();
  };

  private find(requestId: string) { return this.entries.find(entry => entry.args.requestId === requestId); }
  private change(requestId: string, change: Partial<Outgoing>) {
    this.set(this.entries.map(entry => entry.args.requestId === requestId ? { ...entry, ...change } : entry));
  }
  private set(entries: readonly Outgoing[]) {
    if (this.over) return;
    this.entries = entries;
    saveOutgoing(this.person, entries, this.store);
    this.asks.set(entries.some(entry => entry.upload));
    this.listeners.forEach(listener => listener());
  }
  private settle(requestId: string, arrived: Arrived) {
    this.arrivals.get(requestId)?.resolve(arrived);
    this.arrivals.delete(requestId);
  }

  private go(args: SendArgs) {
    const arrival = this.arrival(args.requestId);
    this.next(args.id);
    return arrival;
  }

  private next(ticketId: string) {
    if (this.over) return;
    const words = this.entries.find(entry => entry.args.id === ticketId && entry.state === "waiting" && !entry.upload);
    if (words && !this.busy.has(ticketId)) void this.sendWords(words);
    const photos = this.entries.find(entry => entry.state === "waiting" && entry.upload);
    if (photos && !this.uploading) void this.sendPhotos(photos, photos.upload!);
  }

  private async sendWords({ args, sent }: Outgoing) {
    const { requestId, id } = args;
    this.busy.add(id);
    let failure: Pick<Outgoing, "error" | "refused"> | undefined;
    try { await reconcileUploadWrite(() => this.ways.send(sent ?? args)); }
    catch (error) { failure = { error: errorCode(error) ?? "UNKNOWN_OUTCOME", ...(definitiveUploadRejection(error) ? { refused: true } : {}) }; }
    this.busy.delete(id);
    this.finish(requestId, failure);
    this.next(id);
  }

  private async sendPhotos({ args, sent }: Outgoing, upload: DisposableTicketDraft) {
    const { requestId, id } = args;
    this.uploading = true;
    const arrived = await deliverReply(upload, args, sent, this.ways, sent => this.change(requestId, { sent }));
    this.uploading = false;
    const { error, retryLocked } = upload.getSnapshot();
    // Taken back meanwhile, it is not here any more.
    if (this.find(requestId)) this.finish(requestId, arrived ? undefined : { error: errorCode(error) ?? "UNKNOWN_OUTCOME", ...(retryLocked ? {} : { refused: true, sent: undefined }) });
    this.next(id);
  }

  private finish(requestId: string, failure: Partial<Outgoing> | undefined) {
    if (failure) this.change(requestId, { state: "failed", ...failure });
    else this.set(this.entries.filter(entry => entry.args.requestId !== requestId));
    this.settle(requestId, !failure);
  }
}
