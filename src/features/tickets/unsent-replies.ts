import { useContext, useMemo, useSyncExternalStore } from "react";
import { ReplyDrafts } from "./reply-drafts";
import { keptVersion, onKept, unsentReplies, type Unsent } from "./saved-replies";

const none: ReadonlyMap<string, Unsent> = new Map();

/** What has not arrived, per issue: for lists that say so. */
export function useUnsentReplies() {
  const person = useContext(ReplyDrafts)?.person;
  const version = useSyncExternalStore(onKept, keptVersion);
  // The version says that the kept words are others now.
  return useMemo(() => { void version; return person === undefined ? none : unsentReplies(person); }, [person, version]);
}
