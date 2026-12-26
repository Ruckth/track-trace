import { useContext, useSyncExternalStore } from "react";
import { ReplyDrafts } from "./reply-drafts";
import { keptVersion, onKept, unsentReplies, type Unsent } from "./saved-replies";

type UnsentReplies = ReadonlyMap<string, Unsent>;
const none: UnsentReplies = new Map();
/** The same answer until something else is kept, as React expects. */
let last: { person: string; version: number; unsent: UnsentReplies } | undefined;
function unsentNow(person: string) {
  const version = keptVersion();
  if (last?.person !== person || last.version !== version) last = { person, version, unsent: unsentReplies(person) };
  return last.unsent;
}

/** What has not arrived, per issue: for lists that say so. */
export function useUnsentReplies() {
  const person = useContext(ReplyDrafts)?.person;
  return useSyncExternalStore(onKept, () => person === undefined ? none : unsentNow(person));
}
