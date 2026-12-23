/** After slow work: the focus is still on the control that started it, or went away with it. Only then may it be moved. */
export function focusIsFree(from: Element | null) {
  const now = document.activeElement;
  return !now || now === document.body || now === from;
}
