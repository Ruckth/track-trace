/** The parts that need no player: before and after, numbers, checks, what is left to do, and links. */
import type { Drawing } from "../draw";
import { html } from "../html";
import { TALL } from "../limits";
import { PAGE_WORDS } from "../words";
import type { ChecksPart, ComparePart, LinksPart, NeedsPart, NumbersPart, Shot } from "../types";

export function drawCompare(draw: Drawing, part: ComparePart) {
  const figure = (word: "before" | "after", shot: Shot) => {
    const picture = draw.picture(shot.picture);
    return html`<figure><figcaption><b>${draw.word(word)}</b> · ${draw.text(shot.text)}</figcaption><img src="${draw.source(shot.picture)}" data-picture="${shot.picture}" width="${picture.width}" height="${picture.height}" loading="lazy" decoding="async"${
      draw.attributes({ alt: language => `${PAGE_WORDS[word][language]}: ${draw.plain(shot.text, language)}` })}></figure>`;
  };
  return html`${draw.heading(part.heading)}${part.items.map(item => {
    const { width, height } = draw.picture(item.before.picture);
    return html`<div class="pair${height > width * TALL ? " tall" : ""}">${figure("before", item.before)}${figure("after", item.after)}</div>`;
  })}`;
}

const amount = (value: number) => value.toLocaleString("en-US", { maximumFractionDigits: 2 });

export function drawNumbers(draw: Drawing, part: NumbersPart) {
  return html`${draw.heading(part.heading)}<div class="nums">${part.items.map(item => {
    const most = Math.max(item.now, item.to);
    const row = (word: "now" | "new", value: number) => html`<div class="r ${word}">${draw.word(word)}<div class="bx"><i style="--v:${Math.round(value / most * 620) / 10}%"></i>${amount(value)} ${draw.text(item.unit)}</div></div>`;
    return html`<div><p>${draw.text(item.label)}</p>${row("now", item.now)}${row("new", item.to)}${item.note && html`<small>${draw.text(item.note)}</small>`}</div>`;
  })}</div>`;
}

export function drawChecks(draw: Drawing, part: ChecksPart) {
  const list = (word: "checked" | "notChecked", lines: ChecksPart["checked"], icon: "circle-check" | "circle-dashed") =>
    html`<div${word === "notChecked" && html` class="no"`}><h3>${draw.word(word)}</h3><ul>${lines.map(line => html`<li>${draw.icon(icon)}<span>${draw.text(line)}</span></li>`)}</ul></div>`;
  return html`${draw.heading(part.heading)}<div class="two">${list("checked", part.checked, "circle-check")}${list("notChecked", part.notChecked, "circle-dashed")}</div>`;
}

export function drawNeeds(draw: Drawing, part: NeedsPart) {
  return html`${draw.heading(part.heading)}<ul class="needs">${part.items.map(item => html`<li>${draw.icon("hand")}<div><b>${draw.text(item.what)}</b>${item.why && html`<span class="why">${draw.text(item.why)}</span>`}</div></li>`)}</ul>`;
}

export function drawLinks(draw: Drawing, part: LinksPart) {
  return html`${draw.heading(part.heading)}<ul class="links">${part.items.map(item => html`<li><a href="${item.url}" target="_blank" rel="noopener noreferrer">${draw.text(item.label)}${draw.icon("external-link")}<span class="vh">(${draw.word("newTab")})</span></a></li>`)}</ul>`;
}
