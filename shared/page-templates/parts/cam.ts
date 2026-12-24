/** One place on a screen: a still picture for paper and for a browser without scripts, and a camera when scripts run. */
import type { Drawing } from "../draw";
import { html, jsonAttribute } from "../html";
import type { Look, View, Words } from "../types";
import { drawStage, drawStill } from "./steps";

/** Lower than the picture of a step: it stands inside an answer or beside another one. */
const SHAPE = { tall: 0.8, wide: 0.5 };

export const drawLook = (draw: Drawing, look: Look, alt: Words) => {
  const one = (view: View) => drawStill(draw, view.picture, [view.spot], alt, SHAPE);
  return look.english && draw.two ? draw.perLanguage(language => one(language === "en" ? look.english! : look)) : one(look);
};

/** For the page's script: the picture and the place, in each language when they are different ones. */
export function lookData(look: Look) {
  const view = ({ picture, spot }: View) => jsonAttribute({ p: picture, s: spot });
  return html` data-view='${view(look)}'${look.english && html` data-view-en='${view(look.english)}'`}`;
}

/** The camera. The page's script puts it where a place is shown. A press shows the whole screen, another one the place again. `of`: whose screen, when there are two. */
export const drawCam = (draw: Drawing, of?: Words) => html`<div class="cam js-only">${drawStage(draw)}<button class="zoom" type="button" aria-pressed="false"${!of && draw.label("wholeScreen")}><span class="mag">${draw.icon("search")}</span>${of && html`<span class="vh">${draw.text(of)}: ${draw.word("wholeScreen")}</span>`}</button></div>`;

/** Whether somebody tried it. */
export const drawTested = (draw: Drawing, tested: boolean | undefined) => tested !== undefined && html`<span class="tag ${tested ? "yes" : "no"}">${draw.icon(tested ? "circle-check" : "circle-dashed")}${draw.word(tested ? "tested" : "notTried")}</span>`;
