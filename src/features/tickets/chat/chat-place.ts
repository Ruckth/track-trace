/** The message at the upper edge, measured from the lower edge: a keyboard does not change that distance. Null: at the very end. */
export type Place = { id: string; gap: number } | null;

/** This close to the end the reader still follows the chat, and a new message comes into view. */
const NEAR = 90;
const ROWS = "[data-place]";

/** The box counts from its lower edge, so 0 is the newest message and older ones are below zero. */
export const isAway = (box: HTMLElement) => box.scrollTop <= -NEAR;
/** A box out of sight reads 0 whatever was on screen, so there what was last known counts. */
export const followsEnd = (box: HTMLElement, wasAway: boolean) => !(box.clientHeight ? isAway(box) : wasAway);

/** Its words or pictures. The name above them goes when an older message of the same side joins it. */
const partOf = (row: HTMLElement) => row.querySelector("[data-slot=bubble], [data-slot=pictures]") ?? row;

export function readPlace(box: HTMLElement): Place {
  const edge = box.getBoundingClientRect(), rows = box.querySelectorAll<HTMLElement>(ROWS);
  for (let index = rows.length - 1; index >= 0; index--) {
    const { top } = rows[index].getBoundingClientRect();
    if (top <= edge.top || index === 0) return { id: rows[index].dataset.place!, gap: edge.bottom - partOf(rows[index]).getBoundingClientRect().top };
  }
  return null;
}

/** Puts something at 30% of the height, where the eye looks first, with what came before it still above. */
export function showAt(box: HTMLElement, element: Element) {
  box.scrollTop += element.getBoundingClientRect().top - box.getBoundingClientRect().top - box.clientHeight * .3;
}

export const placeRow = (box: HTMLElement, id: string) => box.querySelector<HTMLElement>(`[data-place="${CSS.escape(id)}"]`);

/** Puts the reader back after messages came, went or changed their height. False when that message is not on the page. */
export function keepPlace(box: HTMLElement, place: Place) {
  if (!place) {
    if (box.scrollTop) box.scrollTop = 0;
    return true;
  }
  const row = placeRow(box, place.id);
  if (!row) return false;
  const moved = box.getBoundingClientRect().bottom - partOf(row).getBoundingClientRect().top - place.gap;
  if (Math.abs(moved) >= 1) box.scrollTop -= moved;
  return true;
}

/** Day names stay in view while their day does. One that lies over a message shows only while the reader scrolls. */
export function markStuckDays(box: HTMLElement) {
  for (const name of box.querySelectorAll<HTMLElement>("[data-slot=chat-day]")) {
    name.toggleAttribute("data-stuck", name.getBoundingClientRect().top - name.parentElement!.getBoundingClientRect().top > 1);
  }
}

/** Where the reader was in each issue, until a reload. News in between makes it void. */
const places = new Map<string, { place: NonNullable<Place>; newest: string | undefined }>();
export function rememberPlace(ticketId: string, place: Place, newest: string | undefined) {
  if (place) places.set(ticketId, { place, newest });
  else places.delete(ticketId);
}
export function rememberedPlace(ticketId: string, newest: string | undefined) {
  const saved = places.get(ticketId);
  return saved?.newest === newest ? saved?.place : undefined;
}
