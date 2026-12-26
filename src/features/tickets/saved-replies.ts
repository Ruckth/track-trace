import type { Id } from "@convex/_generated/dataModel";
import { REPLIES, repliesAreOver, tabStore, type Store } from "@/lib/kept-words";
import type { Outgoing } from "./chat/outbox";
import { outgoingName } from "./kept-outgoing";
import type { ReplySelection } from "./reply-draft";

/** Words not sent yet, kept for one person and one Ticket until this tab closes. A reload keeps them, as it keeps the sign-in. */
export type SavedReply = {
  projectId: Id<"projects">; text: string; selection: ReplySelection;
  /** Files are not kept, only how many there were. */
  files: number;
  /** Set from Send until the answer, so a second try after a reload is the same request. */
  requestId?: string;
};

const start = (person: string) => `${REPLIES}${person}.`;
const listeners = new Set<() => void>();
let version = 0;
let news: ReturnType<typeof setTimeout> | undefined;
/** For those who show what is kept. Typing changes it with every letter, so they hear of it once it rests. */
export const keptVersion = () => version;
export function onKept(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
function changed() {
  if (!listeners.size) return;
  clearTimeout(news);
  news = setTimeout(() => { version++; listeners.forEach(listener => listener()); }, 300);
}

/** Blocked or damaged storage has nothing. */
function read(store: Store | undefined, name: string): unknown {
  try { return JSON.parse(store?.getItem(name) ?? "null"); }
  catch { return undefined; }
}
/** Nothing to keep removes what was there. Full or blocked storage changes nothing for the writer. */
function write(store: Store | undefined, name: string, value: object | undefined) {
  if (repliesAreOver()) return;
  try {
    if (value) store?.setItem(name, JSON.stringify(value));
    else store?.removeItem(name);
  } catch { /* The words live as long as this page. */ }
  changed();
}

const asReply = (value: unknown) => value && typeof value === "object" && "text" in value && typeof value.text === "string"
  && "selection" in value && typeof value.selection === "object" && value.selection ? value as SavedReply : undefined;

export const loadReply = (person: string, ticketId: string, store = tabStore()) => asReply(read(store, start(person) + ticketId));
export const saveReply = (person: string, ticketId: string, reply: SavedReply | undefined, store = tabStore()) => write(store, start(person) + ticketId, reply);

const isOutgoing = (value: unknown): value is Outgoing => Boolean(value && typeof value === "object" && "state" in value && "at" in value
  && "args" in value && value.args && typeof value.args === "object" && "requestId" in value.args && "id" in value.args);

export function loadOutgoing(person: string, store = tabStore()): Outgoing[] {
  const value = read(store, outgoingName(person));
  return Array.isArray(value) ? value.filter(isOutgoing) : [];
}
export const saveOutgoing = (person: string, outgoing: readonly Outgoing[], store = tabStore()) =>
  write(store, outgoingName(person), outgoing.length ? outgoing : undefined);

/** What has not gone on one issue. */
export type Unsent = { text: string; photos: number; state: "typed" | "waiting" | "failed" };

/** Per issue, everything of this person that has not arrived. What failed comes before what waits, and that before what is typed. */
export function unsentReplies(person: string, store = tabStore()): ReadonlyMap<string, Unsent> {
  const unsent = new Map<string, Unsent>();
  try {
    for (let index = 0; index < (store?.length ?? 0); index++) {
      const name = store!.key(index);
      const reply = name?.startsWith(start(person)) && name !== outgoingName(person) ? asReply(read(store, name)) : undefined;
      if (reply) unsent.set(name!.slice(start(person).length), { text: reply.text.trim() || (reply.selection.link?.kind === "external" ? reply.selection.link.url : ""), photos: reply.files, state: "typed" });
    }
  } catch { /* Nothing was stored. */ }
  for (const { args, state } of loadOutgoing(person, store)) {
    const before = unsent.get(args.id);
    if (before?.state === "failed" || (before?.state === "waiting" && state !== "failed")) continue;
    unsent.set(args.id, { text: args.body, photos: args.media?.length ?? 0, state: state === "failed" ? "failed" : "waiting" });
  }
  return unsent;
}
