import { REPLIES, tabStore } from "@/lib/kept-words";

/** Where the messages of one person wait that are on their way. Apart from the code that sends them, because the first screen asks for it. */
export const outgoingName = (person: string) => `${REPLIES}${person}.outgoing`;
export function hasOutgoing(person: string, store = tabStore()) {
  try { return Boolean(store?.getItem(outgoingName(person))); }
  catch { return false; }
}
