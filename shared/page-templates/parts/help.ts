/** If this happens: the questions, and one answer open at a time. On a phone it opens under its question, on a computer beside the list. */
import type { Drawing } from "../draw";
import { html } from "../html";
import type { HelpPart } from "../types";
import { drawCam, drawLook, drawTested, lookData } from "./cam";
import { toStep } from "./guide";

export function drawHelp(draw: Drawing, part: HelpPart) {
  return html`${draw.heading(part.heading)}<div class="ifs" style="--n:${part.items.length}">${part.items.map((item, index) => html`<h3 class="ask"><button type="button" aria-expanded="${index ? "false" : "true"}" aria-controls="help-${index + 1}">${draw.icon(item.icon ?? "circle-help")}<span>${draw.text(item.ask)}</span>${draw.icon("chevron-down")}</button></h3><div class="then${!index && " now"}" id="help-${index + 1}"${item.look && lookData(item.look)}>${item.answer !== undefined && html`<div class="so"><p>${draw.text(item.answer)}</p>${drawTested(draw, item.tested)}</div>`}${
    item.look && html`<div class="pic">${drawLook(draw, item.look, item.answer ?? item.ask)}</div>`}${item.steps && html`<ol>${item.steps.map(step => html`<li><span>${draw.text(step)}</span></li>`)}</ol>`}${
    item.open && html`<p class="unknown">${draw.icon("circle-help")}<span>${draw.text(item.open.ask)} <b>${draw.word("answerFrom")} ${draw.text(item.open.who)}</b></span></p>`}${
    item.section !== undefined && html`<p class="link"><a ${toStep(draw, item.section)}>${draw.word("showMe")}${draw.icon("chevron-right")}</a></p>`}</div>`)}</div>${part.items.some(item => item.look) && drawCam(draw)}`;
}
