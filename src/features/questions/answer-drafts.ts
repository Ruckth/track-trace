import type { Answers } from "./answer-logic";

/** Unsent answers, kept on this device for one customer and one ask. */
export type AnswerDraft = { answers: Answers; index: number; editing?: boolean };

const PREFIX = "track-ease.answers.";
/** Keeps answers while the page stays open, also where storage is blocked. */
const memory = new Map<string, AnswerDraft>();

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem" | "key" | "length">;
function browserStore(): Store | undefined {
  try { return globalThis.localStorage; }
  catch { return undefined; }
}

const key = (customerId: string, askId: string) => `${PREFIX}${customerId}.${askId}`;

export function loadAnswerDraft(customerId: string, askId: string, store = browserStore()): AnswerDraft | undefined {
  const name = key(customerId, askId);
  try {
    const value: unknown = JSON.parse(store?.getItem(name) ?? "null");
    if (value && typeof value === "object" && "answers" in value && typeof value.answers === "object" && value.answers
      && "index" in value && typeof value.index === "number") return value as AnswerDraft;
  } catch { /* Blocked or damaged storage: fall back to this tab's copy. */ }
  return memory.get(name);
}

/** Returns false when the answers only live as long as this page. */
export function saveAnswerDraft(customerId: string, askId: string, draft: AnswerDraft, store = browserStore()) {
  const name = key(customerId, askId);
  memory.set(name, draft);
  try {
    if (!store) return false;
    store.setItem(name, JSON.stringify(draft));
    return true;
  } catch { return false; }
}

export function clearAnswerDraft(customerId: string, askId: string, store = browserStore()) {
  const name = key(customerId, askId);
  memory.delete(name);
  try { store?.removeItem(name); } catch { /* Nothing was stored. */ }
}

/** Sign-out leaves no answers behind, for any customer of this device. */
export function clearAnswerDrafts(store = browserStore()) {
  memory.clear();
  try {
    if (!store) return;
    const names = Array.from({ length: store.length }, (_, index) => store.key(index));
    for (const name of names) if (name?.startsWith(PREFIX)) store.removeItem(name);
  } catch { /* Nothing was stored. */ }
}
