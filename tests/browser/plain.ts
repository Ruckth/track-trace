/**
 * A template page stays calm: only a button that does something, and a switch, has a
 * filled background. Boxes, tables and what is chosen get a thin line, and colour stays
 * in small marks. Coloured boxes turn muddy in the dark look.
 */
import type { Page } from "playwright";

/** Up to this size it is a mark, like a number in a circle. */
const MARK = 40;
/** Up to this height it is a line, like a progress bar. */
const LINE = 8;
/** What may be filled: buttons, switches and the sign of an app a message can go to. And what holds a picture or a design of the reader's own app. */
const FILLED = "a.go,button.go,.retry,input,.app i", PICTURES = ".stage,.th,.still,.dev,.thm,img,svg";

/** The filled boxes that show now, with their part and size. */
export const filledBoxes = (page: Page) => page.evaluate(async ({ MARK, LINE, FILLED, PICTURES }) => {
  // A box that just changed still has its old colour until its transition ends.
  await Promise.all(document.getAnimations().filter(motion => motion instanceof CSSTransition).map(motion => motion.finished.catch(() => {})));
  const paper = getComputedStyle(document.body).backgroundColor;
  return [...new Set([...document.querySelectorAll("body *")].filter(element => element.getClientRects().length && !element.closest(PICTURES) && !element.matches(FILLED)).flatMap(element => ["", "::before", "::after"].flatMap(which => {
    const style = getComputedStyle(element, which || null), box = element.getBoundingClientRect();
    if (style.visibility === "hidden" || style.display === "none" || (which && ["none", "normal"].includes(style.content))) return [];
    const width = which ? parseFloat(style.width) : box.width, height = which ? parseFloat(style.height) : box.height, colour = style.backgroundColor;
    const filled = style.backgroundImage !== "none" || !(colour === paper || colour === "transparent" || /^rgba\(.*, 0\)$|\/ 0\)$/.test(colour));
    if (!filled || Math.min(width, height) <= LINE || Math.max(width, height) <= MARK) return [];
    return [`${element.closest("[data-part]")?.getAttribute("data-part") ?? "page"}: ${element.tagName.toLowerCase()}${[...element.classList].map(name => `.${name}`).join("")}${which} is filled (${Math.round(width)} × ${Math.round(height)})`];
  })))];
}, { MARK, LINE, FILLED, PICTURES });

export async function expectPlain(page: Page, label: string) {
  const boxes = await filledBoxes(page);
  if (boxes.length) throw new Error(`${label}: only a button that does something may have a filled background. Use a thin line:\n${boxes.map(box => `  - ${box}`).join("\n")}`);
}
