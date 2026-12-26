import type { Id } from "@convex/_generated/dataModel";
import { REPLIES, repliesAreOver, tabStore } from "@/lib/kept-words";
import type { ReplySelection } from "./reply-draft";

/** Words not sent yet, kept for one person and one Ticket until this tab closes. A reload keeps them, as it keeps the sign-in. */
export type SavedReply = {
  projectId: Id<"projects">; text: string; selection: ReplySelection;
  /** Files are not kept, only how many there were. */
  files: number;
  /** Set from Send until the answer, so a second try after a reload is the same request. */
  requestId?: string;
};

const name = (person: string, ticketId: string) => `${REPLIES}${person}.${ticketId}`;

export function loadReply(person: string, ticketId: string, store = tabStore()): SavedReply | undefined {
  try {
    const value: unknown = JSON.parse(store?.getItem(name(person, ticketId)) ?? "null");
    if (value && typeof value === "object" && "text" in value && typeof value.text === "string"
      && "selection" in value && typeof value.selection === "object" && value.selection) return value as SavedReply;
  } catch { /* Blocked or damaged storage: the box starts empty. */ }
  return undefined;
}

/** Nothing to keep removes what was there. Full or blocked storage changes nothing for the writer. */
export function saveReply(person: string, ticketId: string, reply: SavedReply | undefined, store = tabStore()) {
  if (repliesAreOver()) return;
  try {
    if (reply) store?.setItem(name(person, ticketId), JSON.stringify(reply));
    else store?.removeItem(name(person, ticketId));
  } catch { /* The words live as long as this page. */ }
}
