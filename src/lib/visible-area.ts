/**
 * Keeps an element the size of what a phone shows above its keyboard, as `--visible-height` and `--visible-top`.
 * `interactive-widget=resizes-content` in index.html already does this where the browser knows it; older iPhones need the numbers.
 */
export function followKeyboard(element: HTMLElement) {
  const viewport = window.visualViewport;
  if (!viewport) return () => {};
  const fit = () => {
    // Let browser magnification work normally. A keyboard changes height at the same scale.
    if (Math.abs(viewport.scale - 1) > 0.01) return;
    element.style.setProperty("--visible-height", `${viewport.height}px`);
    element.style.setProperty("--visible-top", `${viewport.offsetTop}px`);
  };
  fit();
  viewport.addEventListener("resize", fit);
  viewport.addEventListener("scroll", fit);
  return () => {
    viewport.removeEventListener("resize", fit);
    viewport.removeEventListener("scroll", fit);
  };
}

/** For a button beside the words: a press on it leaves the focus in them, so the keyboard of a phone stays open. */
export const keepKeyboard = { onMouseDown: (event: { preventDefault: () => void }) => event.preventDefault() };
