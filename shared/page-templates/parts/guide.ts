/** The parts around the steps of a guide: where to start, and what a status means. */
import type { Drawing } from "../draw";
import { html } from "../html";
import type { StartPart, StatesPart } from "../types";

/** A link to a step. It also works without the page's script, because every step is in the list. */
export const toStep = (draw: Drawing, section: string) => {
  const step = draw.stepOf(section);
  return html`href="#step-${step}" data-step="${step}"`;
};

export function drawStart(draw: Drawing, part: StartPart) {
  return html`${draw.heading(part.heading)}<ul class="start" style="--n:${part.items.length}">${part.items.map(item => html`<li><a ${toStep(draw, item.section)}>${draw.icon(item.icon)}<span><b>${draw.text(item.label)}</b>${item.more && html`<small>${draw.text(item.more)}</small>`}</span>${draw.icon("chevron-right")}</a></li>`)}</ul>`;
}

export function drawStates(draw: Drawing, part: StatesPart) {
  return html`${draw.heading(part.heading)}<ul class="states">${part.items.map(item => html`<li class="${item.colour}">${draw.icon(item.icon)}<div><b>${draw.text(item.name)}</b><span>${draw.text(item.means)}</span></div></li>`)}</ul>`;
}
