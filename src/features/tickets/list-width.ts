/** Where the width somebody gave the list is kept, in pixels. */
export const LIST_WIDTH = "track-ease.list-width";

/** Before the first paint, so the list does not jump. */
export function showSavedWidth(frame: HTMLElement) {
  try {
    const width = Number(window.localStorage.getItem(LIST_WIDTH));
    if (width) frame.style.setProperty("--list", `${width}px`);
  } catch { /* The usual width. */ }
}
