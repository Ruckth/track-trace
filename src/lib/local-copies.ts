import { useEffect, useSyncExternalStore } from "react";

/** Small pictures made on this device. The chat shows them, so it never loads a photo again that was sent from here. */
const MOST_SENT = 30;
/** By the address of the full file, until it is sent. Empty while its small picture is being made. */
const unsent = new Map<string, string>();
/** By the key of the saved file, oldest first. */
const sent = new Map<string, string>();
const listeners = new Set<() => void>();
const changed = () => listeners.forEach(listener => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
let queue = Promise.resolve();

/** Frees a small picture, unless somebody else still shows it. The full file belongs to its draft. */
function release(picture: string | undefined, full?: string) {
  if (picture && picture !== full && ![...unsent.values(), ...sent.values()].includes(picture)) URL.revokeObjectURL(picture);
}

/** One at a time: ten full photos at once take more memory than some phones have. */
export function makeLocalCopy(full: string, file: File) {
  if (unsent.has(full)) return;
  unsent.set(full, "");
  queue = queue.then(async () => {
    if (!unsent.has(full)) return;
    const small = await import("@/lib/send-media").then(({ smallCopy }) => smallCopy(file, file.type)).catch(() => undefined);
    if (!unsent.has(full)) return;
    // A photo that cannot be made small here is shown as it is. A video has no other picture.
    unsent.set(full, small ? URL.createObjectURL(small) : file.type.startsWith("video/") ? "" : full);
    changed();
  });
}

/** The file has gone from the draft, so its address is no longer good. */
export function dropLocalCopy(full: string) {
  const small = unsent.get(full);
  unsent.delete(full);
  release(small, full);
}

/** The file is saved under this key. Its small picture stays for the chat, also after the draft has let the file go. */
export function keepLocalCopy(full: string, key: string) {
  const small = unsent.get(full);
  if (!small || small === full) return;
  sent.set(key, small);
  for (const [oldest, picture] of sent) {
    if (sent.size <= MOST_SENT) break;
    sent.delete(oldest);
    release(picture);
  }
  changed();
}

/** Another person may use this page next. */
export function forgetLocalCopies() {
  const pictures = [...sent.values()];
  sent.clear();
  for (const picture of pictures) release(picture);
}

const localCopy = (name: string) => sent.get(name) ?? unsent.get(name);

/** The small picture of a file by the key it is saved under, or by its address on this device. */
export const useLocalCopy = (key: string, full = key) => useSyncExternalStore(subscribe, () => localCopy(key) ?? localCopy(full));

/** The same for a file that is not sent yet: it is made when somebody first needs it. */
export function usePendingCopy(full: string, file: File) {
  useEffect(() => makeLocalCopy(full, file), [full, file]);
  return useLocalCopy(full);
}
