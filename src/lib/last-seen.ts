import { useEffect, useMemo } from "react";
import { hasSavedSession } from "./saved-session";

const PREFIX = "track-ease.last.";
/** Another build may read the answers differently, so it starts without them. */
const BUILD = import.meta.url;

/** The last answer kept under a name, for as long as this tab holds the sign-in. */
export function lastSeen<Value>(name: string): Value | undefined {
  try {
    const last = JSON.parse(window.sessionStorage.getItem(PREFIX + name) ?? "null") as { build: string; value: Value } | null;
    return last?.build === BUILD && hasSavedSession() ? last.value : undefined;
  } catch { return undefined; }
}

function keep(name: string, value: unknown) {
  // Nothing outlives the sign-in it was read with.
  if (!hasSavedSession()) return;
  try { window.sessionStorage.setItem(PREFIX + name, JSON.stringify({ build: BUILD, value })); }
  catch { /* Full or switched off: the next visit waits for the server, as it did before. */ }
}

/** Signing out and an ended session both leave nothing behind. */
export function forgetLastSeen() {
  try { for (const key of Object.keys(window.sessionStorage)) if (key.startsWith(PREFIX)) window.sessionStorage.removeItem(key); }
  catch { /* Storage is switched off, so nothing was kept. */ }
}

/**
 * The answer this tab saw last, until the server gives the current one. It lets
 * a customer who reloads or comes back read their list at once. It sits beside
 * the sign-in in this tab's storage, so closing the tab removes both.
 */
export function useLastSeen<Value>(name: string | undefined, live: Value | undefined): Value | undefined {
  const last = useMemo(() => name === undefined ? undefined : lastSeen<Value>(name), [name]);
  useEffect(() => { if (name !== undefined && live !== undefined) keep(name, live); }, [name, live]);
  return live === undefined ? last : live;
}
