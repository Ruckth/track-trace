/**
 * Base UI focuses the whole popup when the focused control inside it disappears, and
 * again one frame later. The second time would take focus back from the control a form
 * just chose, such as "Add note" after saving a note, and lose the next key press.
 * Focus that is already on something inside the popup stays there.
 */
export function keepInnerFocus(popup: HTMLElement | null) {
  if (!popup) return;
  popup.focus = options => {
    const active = popup.ownerDocument.activeElement;
    if (active !== popup && popup.contains(active)) return;
    HTMLElement.prototype.focus.call(popup, options);
  };
}
