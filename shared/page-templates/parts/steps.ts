import { boxKey, type Drawing } from "../draw";
import { html, jsonAttribute } from "../html";
import type { IconName } from "../icon-names";
import { TALL } from "../limits";
import { PAGE_WORDS } from "../words";
import type { Act, Box, Step, StepsPart, View, Words } from "../types";

const ACT_ICONS: Record<Act, IconName> = {
  look: "eye", tap: "pointer", type: "keyboard", switch: "toggle-right", check: "square-check-big", pick: "circle-check",
  copy: "copy", attach: "image-plus", scan: "scan-line",
};
const limit = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));
const round = (value: number) => Math.round(value * 100) / 100;

const isTall = (draw: Drawing, name: string) => {
  const { width, height } = draw.picture(name);
  return height > width * TALL;
};

function actIcon(draw: Drawing, picture: string, act: Act): IconName {
  return act === "tap" && !isTall(draw, picture) ? "mouse-pointer-click" : ACT_ICONS[act];
}

/** The part of the picture a step is about, with a frame around every place. */
function still(draw: Drawing, step: Step, views: readonly View[]) {
  const name = views[0].picture;
  return drawStill(draw, name, views.filter(view => view.picture === name).map(view => view.spot), step.alt ?? step.do);
}

/** `shapes`: height by width of the part that shows, for a phone picture and for a wide one. */
export function drawStill(draw: Drawing, name: string, boxes: readonly Box[], alt: Words, shapes = { tall: 1.7, wide: 0.62 }) {
  const picture = draw.picture(name), tall = isTall(draw, name), shape = tall ? shapes.tall : shapes.wide;
  const left = Math.min(...boxes.map(box => box[0])), top = Math.min(...boxes.map(box => box[1]));
  const right = Math.max(...boxes.map(box => box[0] + box[2])), bottom = Math.max(...boxes.map(box => box[1] + box[3]));
  let width = tall ? 100 : limit((right - left) * 1.25, 38, 100);
  let height = width * picture.width / picture.height * shape;
  if (height < (bottom - top) * 1.1) {
    height = Math.min(100, (bottom - top) * 1.1);
    width = Math.min(100, height * picture.height / picture.width / shape);
  }
  const x = limit((left + right) / 2 - width / 2, 0, 100 - width), y = limit((top + bottom) / 2 - height / 2, 0, Math.max(0, 100 - height));
  return html`<span class="still" style="aspect-ratio:${round(1 / shape)}"><img src="${draw.source(name)}" data-picture="${name}" loading="lazy" decoding="async"${draw.attributes({ alt })} style="width:${round(1e4 / width)}%;left:${round(-x / width * 100)}%;top:${round(-y / height * 100)}%">${
    boxes.map(box => html`<i style="left:${round((box[0] - x) / width * 100)}%;top:${round((box[1] - y) / height * 100)}%;width:${round(box[2] / width * 100)}%;height:${round(box[3] / height * 100)}%"></i>`)}</span>`;
}

const inEnglish = (step: Step) => step.moves.some(move => move.english);
const english = (step: Step) => step.moves.map(move => move.english ?? move);

function moves(draw: Drawing, views: readonly View[]) {
  return jsonAttribute(views.map(move => {
    if (move.act !== "look") draw.need(actIcon(draw, move.picture, move.act));
    const paper = move.on && draw.picture(move.picture).papers?.[boxKey(move.on)];
    return { p: move.picture, s: move.spot, ...(move.act === "look" ? {} : { a: move.act }), ...(move.on ? { on: move.on } : {}), ...(move.from ? { f: move.from } : {}), ...(paper ? { paper } : {}), ...(move.was ? { was: move.was } : {}) };
  }));
}

/** One picture with a camera and one mark. The page's script fills it. */
export const drawStage = (draw: Drawing) => html`<div class="stage"><div class="lays"></div><div class="over"><div class="fx"></div><i class="ring" style="opacity:0"></i><i class="fg"></i></div><button class="retry" type="button" hidden>${draw.word("retry")}</button></div>`;

/** Every step as a list, and a player that shows them one by one when scripts run. */
export function drawSteps(draw: Drawing, part: StepsPart) {
  const steps = part.sections.flatMap((section, index) => section.items.map(step => ({ step, section, index })));
  const tallest = steps.some(({ step }) => step.moves.some(move => isTall(draw, move.picture)));
  let number = 0;
  const lists = part.sections.map((section, index) => html`${section.name && html`<h3 class="sect">${draw.text(section.name)}</h3>`}<ol class="stills${section.items.every(step => isTall(draw, step.moves[0].picture)) ? " tall3" : ""}" start="${number + 1}">${
    section.items.map(step => {
      const where = step.where ?? section.name;
      return html`<li id="step-${++number}" data-section="${index}" data-moves='${moves(draw, step.moves)}'${inEnglish(step) && html` data-moves-en='${moves(draw, english(step))}'`}>${
        inEnglish(step) && draw.two ? draw.perLanguage(language => still(draw, step, language === "en" ? english(step) : step.moves)) : still(draw, step, step.moves)}<p class="n">${number}/${steps.length}${where && html` · ${draw.text(where)}`}</p><p class="do">${draw.text(step.do)}</p>${
        step.result && html`<p class="res">${draw.icon("circle-check")}<span>${draw.text(step.result)}</span></p>`}${step.more && html`<p class="note">${draw.text(step.more)}</p>`}<span class="says">${step.moves.map(move => html`<span>${move.say && draw.text(move.say)}</span>`)}</span></li>`;
    })}</ol>`);
  const thumb = (step: Step, index: number) => html`<button class="th" type="button"${draw.attributes({ "aria-label": language => `${PAGE_WORDS.step[language]} ${index + 1}: ${draw.plain(step.do, language)}` })}>${draw.icon(actIcon(draw, step.moves[0].picture, step.moves[0].act))}<b>${index + 1}</b></button>`;
  return html`<div class="head">${draw.heading(part.heading) ?? html`<span></span>`}${steps.length > 1 && html`<span class="seg mode js-only" role="group"${draw.label("howToRead")}><button type="button" aria-pressed="true">${draw.icon("play")}${draw.word("oneByOne")}</button><button type="button" aria-pressed="false">${draw.icon("layout-grid")}${draw.word("allSteps")}</button></span>`}</div>
<div class="play bleed js-only${tallest ? " tallest" : ""}" role="group"${draw.label("steps")}><div class="tl" aria-hidden="true">${part.sections.map(section => html`<div style="flex:${section.items.length}">${section.items.map(() => html`<i></i>`)}</div>`)}</div>${drawStage(draw)}<div class="side"><div class="cap" aria-live="polite"></div><div class="ctl"${steps.length < 2 && html` hidden`}><button class="sq" type="button"${draw.label("previous")}>${draw.icon("chevron-left")}</button><button class="go" type="button"><span>${draw.icon("play")}${draw.word("play")}</span><span hidden>${draw.icon("pause")}${draw.word("pause")}</span></button><button class="sq" type="button"${draw.label("next")}>${draw.icon("chevron-right")}</button></div></div>${
    steps.length > 1 && html`<div class="strip"><div class="thumbs">${part.sections.map((section, index) => html`<div class="grp" style="--n:${section.items.length}">${section.name && html`<span>${draw.text(section.name)}</span>`}<div>${steps.map((item, at) => item.index === index && thumb(item.step, at))}</div></div>`)}</div></div>`}</div>
${lists}`;
}
