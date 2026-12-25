/**
 * The app's own screens follow the same rule as a template page (plain.ts): only a button
 * that does something has a filled background. What is chosen, status boxes, notices, answers
 * and chips stay plain with at most a thin line, and colour stays in small marks.
 */
import type { Page } from "playwright";

/** Up to this size it is a mark, like a number in a circle. */
const MARK = 40;
/** Up to this height it is a line, like a progress bar. */
const LINE = 8;
/** Glass panels, dialogs, menus and fields carry the picture behind the app in their own tint. */
const GLASS = "[class*='aurora-'],.ticket-surface,.ticket-lane,.glass-field,[data-sonner-toast]";
/** The bar of the app and of an open Ticket stay put, so they must cover what scrolls under them. */
const BAR = "header,nav";
/** Fields, switches, and what holds a photo, a drawing or a page of the reader. */
const FREE = "input,select,textarea,[role=switch]", PICTURES = "img,svg,video,canvas,iframe";
const ACTION = "button,a[href],summary,[role=button],[role^=menuitem]";
/** A button that shows what is chosen, open or its state is not only an action. */
const CHOSEN = "[aria-pressed=true],[aria-selected=true],[aria-checked=true],[aria-current]:not([aria-current=false]),[aria-expanded=true]:not([aria-haspopup]),[data-state]";

/** The filled boxes that show now, with their size and first words. */
export async function filledBoxes(page: Page) {
  // A pointer resting on a row fills it; that is hover, not the look of the screen.
  await page.mouse.move(0, 0);
  return await page.evaluate(async ({ MARK, LINE, GLASS, BAR, FREE, PICTURES, ACTION, CHOSEN }) => {
    // A box that just changed still has its old colour until its transition ends.
    await Promise.all(document.getAnimations().filter(motion => motion instanceof CSSTransition).map(motion => motion.finished.catch(() => {})));
    const root = getComputedStyle(document.documentElement);
    const tints = ["--glass-fill", "--edge-tint", "--canvas-wash"].map(name => root.getPropertyValue(name).trim().split(/\s+/).join());
    const paper = getComputedStyle(document.body).backgroundColor;
    const boxes = [...document.querySelectorAll("body *")].filter(element => element.getClientRects().length
      && !element.closest(`${PICTURES},[inert]`) && !element.matches(FREE) && !(element.matches(ACTION) && !element.matches(CHOSEN)));
    return [...new Set(boxes.flatMap(element => ["", "::before", "::after"].flatMap(which => {
      const style = getComputedStyle(element, which || null), box = element.getBoundingClientRect(), colour = style.backgroundColor;
      if (element.matches(BAR) && getComputedStyle(element).position === "sticky") return [];
      if (style.visibility === "hidden" || style.display === "none" || (which && ["none", "normal"].includes(style.content))) return [];
      const width = which ? parseFloat(style.width) : box.width, height = which ? parseFloat(style.height) : box.height;
      if (!(Math.min(width, height) > LINE && Math.max(width, height) > MARK)) return [];
      const glass = element.matches(GLASS);
      const clear = colour === paper || colour === "transparent" || /^rgba\(.*, 0\)$|\/ 0\)$/.test(colour)
        || (glass && tints.includes((colour.match(/[\d.]+/g) ?? []).slice(0, 3).join()));
      if (clear && (glass || style.backgroundImage === "none")) return [];
      const words = (element.getAttribute("aria-label") ?? (element as HTMLElement).innerText ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
      const part = element.closest("[data-slot]")?.getAttribute("data-slot") ?? "page";
      const fill = [...element.classList].filter(name => /(^|:)!?bg-|^step-/.test(name) && !/hover|active:|focus/.test(name)).map(name => `.${name}`).join("");
      return [`${part}: ${element.tagName.toLowerCase()}${fill}${which} "${words}" is filled with ${colour} (${Math.round(width)} × ${Math.round(height)})`];
    })))];
  }, { MARK, LINE, GLASS, BAR, FREE, PICTURES, ACTION, CHOSEN });
}

/** Every screen is checked before this fails, so one run lists all that is left. */
export function formatBoxes(screens: { screen: string; boxes: string[] }[]) {
  return `Only a button that does something may have a filled background. Use a thin line:\n${screens.map(({ screen, boxes }) => `${screen}\n${boxes.map(box => `  - ${box}`).join("\n")}`).join("\n")}`;
}
