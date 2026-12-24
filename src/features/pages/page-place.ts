import type { PagePlace } from "../../../shared/page-messages";

/**
 * Where a reader was on a page: a page in a locked frame cannot store anything, so
 * this device keeps it. Only a step number and a language, for the last few pages.
 */
const KEY = "track-ease.pages", KEPT = 30;
export type SavedPlace = Pick<PagePlace, "step" | "language">;
type Saved = [pageId: string, place: SavedPlace][];

type Store = Pick<Storage, "getItem" | "setItem">;
function browserStore(): Store | undefined {
  try { return globalThis.localStorage; }
  catch { return undefined; }
}

function read(store: Store | undefined): Saved {
  try {
    const value: unknown = JSON.parse(store?.getItem(KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((entry): entry is Saved[number] => Array.isArray(entry) && typeof entry[0] === "string" && !!entry[1] && typeof entry[1] === "object") : [];
  } catch { return []; }
}

export const loadPlace = (pageId: string, store = browserStore()): SavedPlace => read(store).find(([id]) => id === pageId)?.[1] ?? {};

export function savePlace(pageId: string, change: SavedPlace, store = browserStore()) {
  const all = read(store), before = all.find(([id]) => id === pageId)?.[1];
  try { store?.setItem(KEY, JSON.stringify([[pageId, { ...before, ...change }], ...all.filter(([id]) => id !== pageId)].slice(0, KEPT))); }
  catch { /* Storage can be blocked or full. The page then starts at its beginning. */ }
}
