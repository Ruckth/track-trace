/** Unsent words that stay on this device. Loads with the first screen, because signing out has to remove them. */
export type Store = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;

export const tabStore = (): Store | undefined => {
  try { return globalThis.sessionStorage; }
  catch { return undefined; }
};

/** Removes what is kept under names with this start, except those that also start with `keep`. */
export function forgetKept(store: Store | undefined, start: string, keep?: string) {
  try {
    if (!store) return;
    const names = Array.from({ length: store.length }, (_, index) => store.key(index));
    for (const name of names) if (name?.startsWith(start) && !(keep && name.startsWith(keep))) store.removeItem(name);
  } catch { /* Nothing was stored. */ }
}

export const REPLIES = "track-ease.replies.";
/** Signed out in this page: no reply is saved any more, and unsent files do not keep the page open. */
let over = false;
export const repliesAreOver = () => over;
/** Signing out leaves no replies behind. With `keep`, that person is signed in and only the words of others go. */
export function forgetReplies(keep?: string, store = tabStore()) {
  over = !keep;
  forgetKept(store, REPLIES, keep && `${REPLIES}${keep}.`);
}
