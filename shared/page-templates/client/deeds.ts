/**
 * What an action looks like on a still picture. The picture shows the end: the
 * text is typed, the box is ticked. The page hides that place and shows it again
 * the way it happens in real life. All places are in percent of the picture, so
 * they follow the camera and the magnifier.
 */
import { calm, limit, make, type Box, type Picture } from "./core";

export type Deed = { act: string; spot: Box; on?: Box; from?: Box; paper?: string; was?: string };

function boxAt([left, top, width, height]: Box, className: string, ...children: HTMLElement[]) {
  const element = make("i", `a ${className}`, ...children);
  element.style.cssText = `left:${left}%;top:${top}%;width:${width}%;height:${height}%`;
  return element;
}

/** A piece of the picture itself, lying exactly on its own place. */
function pieceOf(picture: Picture, box: Box, className: string) {
  const [left, top, width, height] = box;
  const element = boxAt(box, className);
  const from = (start: number, size: number) => size >= 100 ? 0 : start / (100 - size) * 100;
  element.style.background = `url("${picture.src}") ${from(left, width)}% ${from(top, height)}%/${1e4 / width}% ${1e4 / height}%`;
  return element;
}

/** The true pixels from before, when the tool took them. */
function before(element: HTMLElement, deed: Deed) {
  if (deed.was) {
    element.style.background = `url("${deed.was}") 0 0/100% 100%`;
    element.classList.add("was");
  }
  return element;
}

const deedMakers: Record<string, (picture: Picture, deed: Deed, on: Box) => HTMLElement[]> = {
  type(picture, deed, on) {
    const element = boxAt(on, "ty", before(make("b"), deed), make("u"));
    // About one stop per letter, from the shape of the typed text.
    const letters = limit(Math.round(on[2] * picture.w / on[3] / picture.h * 1.9), 3, 34);
    element.style.setProperty("--n", String(letters));
    element.style.setProperty("--t", `${Math.min(1.25, letters * 0.13)}s`);
    return [element];
  },
  switch(picture, deed, on) {
    if (deed.was) return [before(boxAt(on, "cv"), deed), pieceOf(picture, on, "sl")];
    const element = boxAt(on, "swi", make("b"));
    element.style.setProperty("--k", `${0.8 * on[3] * picture.h / (on[2] * picture.w) * 100}%`);
    return [element];
  },
  check: (picture, deed, on) => [before(boxAt(on, deed.was ? "cv" : "cv empty"), deed), pieceOf(picture, on, "ck")],
  copy: (picture, _deed, on) => [boxAt(on, "cs"), pieceOf(picture, on, "cc")],
  attach: (picture, _deed, on) => [boxAt(on, "cv"), pieceOf(picture, on, "cd")],
  scan: (_picture, _deed, on) => [boxAt(on, "sc", make("b"))],
};

/** `hold` keeps an action at its start until its turn comes. */
export function deedsOf(picture: Picture, deed: Deed, hold: boolean) {
  const on = deed.act === "scan" ? deed.on ?? deed.spot : deed.on;
  const maker = deedMakers[deed.act];
  if (calm() || !maker || !on) return [];
  return maker(picture, deed, on).map(element => {
    if (deed.paper) element.style.setProperty("--paper", deed.paper);
    if (hold) element.classList.add("hold");
    return element;
  });
}
