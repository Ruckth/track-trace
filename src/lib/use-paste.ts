import { useEffect, useEffectEvent } from "react";
import { isInFront } from "@/lib/file-drop";

/**
 * Paste works anywhere on the page while `form` is the one to write in. With nothing selected the words go into its box,
 * and a screenshot goes to `onFiles`. Spreadsheet cells and Word text carry words and a picture of them: the words are what was meant.
 */
export function usePaste({ form, enabled, onFiles, onWords }: {
  form: () => Element | null | undefined;
  enabled: boolean;
  /** Missing while files cannot be added. */
  onFiles?: (files: File[]) => void;
  /** Returns true when it used the words itself. */
  onWords?: (words: string) => boolean;
}) {
  const paste = useEffectEvent((event: ClipboardEvent) => {
    const { target, clipboardData: data } = event, place = form();
    if (event.defaultPrevented || !data || !place || !(target instanceof Element) || !isInFront(place)) return;
    const box = place.querySelector("textarea");
    const files = data.types.includes("text/plain") && data.types.includes("text/html") ? [] : Array.from(data.files);
    const other = target !== box && target.closest("input, textarea, [contenteditable]");
    // Another field keeps its own words, but a picture means nothing to one in the same form.
    if (other && !(files.length && place.contains(other))) return;
    if (!other) box?.focus({ preventScroll: true });
    if (files.length && onFiles) { event.preventDefault(); onFiles(files); }
    else if (!files.length && !other && onWords?.(data.getData("text"))) event.preventDefault();
  });
  useEffect(() => {
    if (!enabled) return;
    const listener = (event: ClipboardEvent) => paste(event);
    window.addEventListener("paste", listener);
    return () => window.removeEventListener("paste", listener);
  }, [enabled]);
}
