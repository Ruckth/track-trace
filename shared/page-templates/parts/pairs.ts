/** Two sides: one fact at a time, where it stands in both systems. Without a script every fact shows, with small pictures. */
import type { Drawing } from "../draw";
import { html } from "../html";
import { signOf, type PairSign } from "../pairs";
import type { PairCase, PairSide, PairsPart, Words } from "../types";
import type { PageWord } from "../words";
import { drawCam, drawLook, drawTested, lookData } from "./cam";

const SIGN: Record<PairSign, { word: PageWord; kind: string }> = {
  "=": { word: "same", kind: "yes" }, "≠": { word: "differs", kind: "off" }, "→": { word: "goesWith", kind: "" }, "…": { word: "oneSide", kind: "" },
};
const drawSign = (draw: Drawing, sign: PairSign, more = "") => html`<span class="eq ${SIGN[sign].kind}${more}"><span aria-hidden="true">${sign}</span><span class="vh">${draw.word(SIGN[sign].word)}</span></span>`;

function drawSide(draw: Drawing, side: PairSide, name: Words, place: "s1" | "s2") {
  const nothing = "none" in side;
  return html`<div class="half ${place}"${!nothing && lookData(side)}>${nothing ? html`<p class="blank">${draw.icon("circle-slash")}<span>${draw.text(side.none)}</span></p>` : html`<div class="pic">${drawLook(draw, side, side.shows)}</div>`}<p class="under"><span>${draw.text(name)}</span>${!nothing && html`<b>${draw.text(side.shows)}</b>`}</p></div>`;
}

/** What a case came to, small enough for its button: a number that differs is never hidden behind it. */
const caseMark = (draw: Drawing, { facts, tested }: PairCase) => facts.some(fact => signOf(fact) === "≠") ? drawSign(draw, "≠", " mk") : html`<span class="tag ${tested ? "yes" : "no"}">${draw.icon(tested ? "circle-check" : "circle-dashed")}</span>`;

export function drawPairs(draw: Drawing, { heading, sides, cases }: PairsPart) {
  const pressed = (index: number) => html` aria-pressed="${index ? "false" : "true"}"`, many = cases.length > 1;
  return html`${draw.heading(heading)}<div class="duo">${many && html`<div class="picks js-only" role="group"${draw.label("whichCase")}>${cases.map((item, index) => html`<button type="button"${pressed(index)}>${caseMark(draw, item)}<span>${draw.text(item.name)}</span></button>`)}</div>`}${
    cases.map((item, index) => html`<div class="case${!index && " now"}"><h3${many && html` class="named"`}>${draw.text(item.name)}</h3>${
      item.facts.length > 1 && html`<div class="facts js-only" role="group"${draw.label("whatToSee")}>${item.facts.map((fact, at) => html`<button type="button"${pressed(at)}><span>${draw.text(fact.label)}</span>${drawSign(draw, signOf(fact), " mk")}</button>`)}</div>`}<ol${item.facts.length > 1 && html` class="many"`}>${
      item.facts.map((fact, at) => html`<li class="fact${!at && " now"}"><b class="what">${draw.text(fact.label)}</b>${drawSide(draw, fact.here, sides[0], "s1")}${drawSign(draw, signOf(fact))}${drawSide(draw, fact.there, sides[1], "s2")}</li>`)}</ol><div class="end"><p>${draw.text(item.result)}</p>${drawTested(draw, item.tested)}${
      (item.sent || item.kept) && html`<ul>${item.sent && html`<li>${draw.icon("send")}<span>${draw.word("sent")}: ${draw.text(item.sent)}</span></li>`}${item.kept && html`<li>${draw.icon("lock")}<span>${draw.word("kept")}: ${draw.text(item.kept)}</span></li>`}</ul>`}</div></div>`)}${
    sides.map((name, index) => html`<div class="${index ? "s2" : "s1"} at js-only">${drawCam(draw, name)}</div>`)}</div>`;
}
