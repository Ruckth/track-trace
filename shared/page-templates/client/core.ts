/**
 * Browser code of a template page. `scripts/pages/build-client.mjs` joins these
 * files into one script per page, so they may import only each other, and every
 * top-level name must be used once across this folder.
 */
import type { PageMessage } from "../../page-messages";
import type { Box } from "../types";

/** What the page's script needs to know about a picture: address, width and height. */
export type Picture = { src: string; w: number; h: number };
/** What the page and the app tell each other: `shared/page-messages.ts`. A page on its own has nobody to tell. */
export const inApp = parent !== window;
export const tellApp = (message: Omit<PageMessage, "page">) => { if (inApp) parent.postMessage({ page: 1, ...message } satisfies PageMessage, "*"); };
/** Where to begin: the app remembers it, because a page here cannot store anything. */
export const startPlace = new URLSearchParams(location.hash.slice(1));

type Child = Node | string | null | undefined | false;

export const partSetups: Record<string, (part: HTMLElement) => void> = {};

export const find = <T extends Element = HTMLElement>(root: ParentNode, selector: string) => root.querySelector<T>(selector)!;
export const findAll = <T extends Element = HTMLElement>(root: ParentNode, selector: string) => [...root.querySelectorAll<T>(selector)];

export function make(tag: string, className = "", ...children: Child[]) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.append(...children.filter((child): child is Node | string => !!child));
  return element;
}

export function makeSvg(tag: string, attributes: Record<string, string | number>, ...children: Node[]) {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, String(value));
  element.append(...children);
  return element;
}

/** An icon the page already carries. */
export const icon = (name: string) => makeSvg("svg", { class: "ic", "aria-hidden": "true" }, makeSvg("use", { href: `#i-${name}` }));

/** The reader asked for less motion: actions show their end at once and nothing starts by itself. */
export const calm = () => matchMedia("(prefers-reduced-motion:reduce)").matches;
const savesData = () => !!(navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
export const mayStart = () => !calm() && !savesData();

export const limit = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

export function place(element: HTMLElement | SVGElement, styles: Record<string, string | number>) {
  for (const [key, value] of Object.entries(styles)) element.style.setProperty(key, typeof value === "number" ? `${value}px` : value);
}

/** Runs after the size changed, outside the observer's own turn. */
export const onResize = (element: Element, run: () => void) => new ResizeObserver(() => requestAnimationFrame(run)).observe(element);

/**
 * Calls back when most of an element is on the screen, and again when it has
 * gone. Something taller than the screen counts once it fills most of it.
 */
export function onView(element: Element, run: (visible: boolean) => void) {
  let shown = false;
  new IntersectionObserver(entries => {
    const entry = entries[entries.length - 1];
    // The app loads a page ahead without giving it any room; nothing starts there.
    const enough = entry.intersectionRect.height > 0 && (entry.intersectionRatio >= 0.6 || entry.intersectionRect.height >= innerHeight * 0.7);
    if (enough && !shown) { shown = true; run(true); } else if (shown && entry.intersectionRatio < 0.25) { shown = false; run(false); }
  }, { threshold: [0, 0.2, 0.4, 0.6, 0.8, 1] }).observe(element);
}

export const pictureData = JSON.parse(document.getElementById("pictures")?.textContent || "{}") as Record<string, Picture>;
// The first picture is inside the page as an image; its data is not written twice.
for (const [name, picture] of Object.entries(pictureData)) if (!picture.src) picture.src = find<HTMLImageElement>(document, `img[data-picture="${CSS.escape(name)}"]`).src;

export const isTall = (picture: Picture) => picture.h > picture.w * 1.3;

/** The words of an element in the language the reader chose, also while it is hidden. */
export function wordsOf(element: Element) {
  const own = element.querySelector(`:scope>span[lang="${document.documentElement.lang}"]`);
  return (own ?? element).textContent ?? "";
}

/** Which of two buttons in a group is chosen. */
export function choose(group: Element, chosen: Element) {
  for (const button of findAll(group, "button")) button.setAttribute("aria-pressed", String(button === chosen));
}

export type { Box };
