/** The button that opens a Ticket in the staff list, where it is on screen. */
export function ticketTrigger(id: string | undefined) {
  if (!id) return undefined;
  const found = document.getElementById("staff-ticket-results")?.querySelectorAll<HTMLElement>(`[data-ticket-id="${CSS.escape(id)}"]`);
  return Array.from(found ?? []).find(onScreen);
}

/** Moves the keyboard without moving the page, unless the target is out of sight. */
export function focusQuietly(target: HTMLElement | null | undefined) {
  target?.focus({ preventScroll: true });
  const rect = target?.getBoundingClientRect();
  if (rect && (rect.bottom <= 0 || rect.top >= innerHeight)) target?.scrollIntoView({ block: "nearest" });
}

const onScreen = (element: HTMLElement) => element.getClientRects().length > 0;

/**
 * Remembers where a row is, before a change can take it away from under the keyboard. The returned check moves focus to
 * the row that took its place, or to the next one; on the Board that is within the lane. It answers true once there is
 * nothing left to watch. Somebody who is already somewhere else stays there.
 */
export function watchRow(id: string): () => boolean {
  const trigger = ticketTrigger(id);
  if (!trigger) return () => true;
  const list = trigger.closest<HTMLElement>('[data-slot="kanban-column"]') ?? document.getElementById("staff-ticket-results");
  const ids = Array.from(list?.querySelectorAll<HTMLElement>("[data-ticket-id]") ?? []).filter(onScreen).map(row => row.dataset.ticketId!);
  const index = ids.indexOf(id);
  const active = document.activeElement;
  // The pressed button can go while its row stays: Resolved has no next step.
  const pressed = active && trigger.closest("[data-ticket-row], tr")?.contains(active) ? active : null;
  return () => {
    const left = !trigger.isConnected;
    if (!left && (!pressed || pressed.isConnected)) return false;
    if (document.activeElement && document.activeElement !== document.body) return true;
    const order = left ? [...ids.slice(index + 1), ...ids.slice(0, index).reverse(), id] : [id];
    focusQuietly(order.map(ticketTrigger).find(Boolean) ?? document.getElementById("staff-ticket-results"));
    return true;
  };
}
