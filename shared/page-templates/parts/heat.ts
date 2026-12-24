/**
 * The table of a Check. Both moments are in the page: `wf` is what was found, `wa`
 * is what is left after the fixes. The page's script only says which one shows. The
 * list at the end has every word, and the script reads the problems from there.
 */
import type { Drawing } from "../draw";
import { heatRows, isLeft, HEAT_WEIGHT } from "../heat";
import { html, jsonAttribute, type Html } from "../html";
import type { IconName } from "../icon-names";
import { HEAT_LEVELS, type HeatItem, type HeatLevel, type HeatPart, type HeatStatus, type Look } from "../types";
import { drawStage } from "./steps";

const STATUS_ICONS: Record<HeatStatus, IconName> = { fixed: "circle-check", half: "circle-dot-dashed", planned: "clock" };

/** One, two or three bars, so the level never depends on a colour. */
const bars = (level: HeatLevel) => html`<span class="lv3 l${HEAT_WEIGHT[level]}" aria-hidden="true"><i></i><i></i><i></i></span>`;

export function drawHeat(draw: Drawing, part: HeatPart) {
  const rows = heatRows(part), items = rows.flatMap(row => row.cells.flat()), left = items.filter(isLeft), number = new Map(items.map((item, index) => [item, index]));
  const status = (item: HeatItem) => html`${draw.icon(STATUS_ICONS[item.status])}${draw.word(item.status)}`;

  const count = (moment: "wf" | "wa", now: readonly HeatItem[]) => {
    const parts = [...HEAT_LEVELS.map(level => ({ level: level as string, n: now.filter(item => item.level === level).length, sign: bars(level), name: draw.word(level) })),
      { level: "ok", n: items.length - now.length, sign: draw.icon("check"), name: draw.word("fixed") }].filter(item => item.n);
    return html`<div class="${moment}"><div class="bars" aria-hidden="true">${parts.map(({ level, n }) => html`<i class="${level}" style="flex:${n}"></i>`)}</div><ul class="lab">${parts.map(({ level, n, sign, name }) => html`<li><i class="${level}"></i>${sign}<span>${n} ${name}</span></li>`)}</ul></div>`;
  };

  /** The worst problem of a cell by its name, the others by their number or, with more room, by name too. */
  const inCell = (moment: "wf" | "wa", now: readonly HeatItem[]): Html => {
    const [top, ...others] = now;
    if (!top) return html`<span class="${moment} okay">${draw.icon("check")}<span>${draw.word("fixed")}</span></span>`;
    const more = moment === "wa" ? html`<small class="st">${status(top)}${others.length > 0 && html` +${others.length}`}</small>`
      : others.length > 0 && html`<small><span class="lg">+ ${others.map((item, index) => html`${index > 0 && ", "}${draw.text(item.label)}`)}</span><span class="sm">+${others.length}</span></small>`;
    return html`<span class="${moment}">${bars(top.level)}<b>${draw.text(top.label)}</b>${more}<span class="vh"> (${draw.word(top.level)})</span></span>`;
  };
  const cell = (list: readonly HeatItem[]) => {
    if (!list.length) return html`<td class="f-ok a-ok"><span class="c okay">${draw.word("fine")}</span></td>`;
    const now = list.filter(isLeft);
    return html`<td class="f-${list[0].level} a-${now[0]?.level ?? "ok"}"><button class="c" type="button" aria-pressed="false" data-found="${number.get(list[0])}" data-left="${number.get(now[0] ?? list[0])}">${inCell("wf", list)}${inCell("wa", now)}</button></td>`;
  };
  const table = html`<table class="ht"><caption class="vh">${draw.word("byScreen")}</caption><thead><tr><th scope="col">${draw.word("screen")}</th>${part.kinds.map(kind => html`<th scope="col">${draw.text(kind.name)}</th>`)}<th scope="col" class="tt"><span class="wf">${draw.word("found")}</span><span class="wa">${draw.word("left")}</span></th></tr></thead><tbody>${rows.map(({ place, cells }) => {
    const all = cells.flat(), rest = all.filter(isLeft).length, picture = all[0]?.before.picture, size = picture ? draw.picture(picture) : undefined;
    return html`<tr><th scope="row"><span class="rowh">${picture && size && html`<img class="pv" src="${draw.source(picture)}" data-picture="${picture}" alt="" width="${size.width}" height="${size.height}" loading="lazy" decoding="async">`}<span>${draw.text(place.name)}${place.who && html`<small>${draw.text(place.who)}</small>`}</span></span></th>${cells.map(cell)}<td class="tt"><span class="wf${!all.length && " zero"}">${all.length}</span><span class="wa${!rest && " zero"}">${rest}</span></td></tr>`;
  })}</tbody></table>`;

  const view = (look: Look, english: boolean) => { const { picture, spot } = english ? look.english ?? look : look; return { p: picture, s: spot }; };
  const views = (item: HeatItem, english = false) => jsonAttribute({ b: view(item.before, english), ...(item.after ? { a: view(item.after, english) } : {}) });
  const places = new Map(part.places.map(place => [place.id, place]));
  const list = html`<details class="tech all"><summary>${draw.icon("list")}<span>${draw.word("allProblems")} (${items.length})</span>${draw.icon("chevron-down")}</summary><div class="wrap" tabindex="0" role="region"${draw.label("allProblems")}><table><thead><tr>${(["where", "problem", "level", "fix"] as const).map(word => html`<th scope="col">${draw.word(word)}</th>`)}</tr></thead><tbody>${items.map(item => {
    const place = places.get(item.place)!;
    return html`<tr data-cell="${item.place} ${item.kind}" data-level="${item.level}" data-status="${item.status}" data-views='${views(item)}'${(item.before.english || item.after?.english) && html` data-views-en='${views(item, true)}'`}><td><span class="at">${draw.text(place.name)}${place.who && html` · ${draw.text(place.who)}`}</span></td><td><b class="name">${draw.text(item.label)}</b> <span class="problem">${draw.text(item.problem)}</span></td><td><span class="level">${bars(item.level)}<span>${draw.word(item.level)}</span></span></td><td><b class="now ${item.status}">${status(item)}</b> <span class="fixing">${draw.text(item.fix)}</span></td></tr>`;
  })}</tbody></table></div></details>`;

  // Before anybody fixed something there is only one moment, and the plan stands right under the problem.
  const twoMoments = items.some(item => item.status !== "planned" || item.after);
  const toggle = twoMoments && html`<span class="seg when js-only" role="group"${draw.label("whenFound")}><button type="button" aria-pressed="true">${draw.icon("search")}${draw.word("whenFound")}</button><button type="button" aria-pressed="false">${draw.icon("sparkles")}${draw.word("afterFixes")}</button></span>`;
  const see = html`<div class="see js-only"><div class="bleed">${drawStage(draw)}</div><div class="info"><div class="sib" role="group"${draw.label("sameCell")} hidden></div><div class="what" aria-live="polite"></div>${twoMoments && html`<button class="go flip" type="button"><span class="showfix">${draw.icon("sparkles")}${draw.word("showFix")}</span><span class="showplan">${draw.icon("sparkles")}${draw.word("showPlan")}</span><span class="showproblem">${draw.icon("undo-2")}${draw.word("showProblem")}</span></button>`}<div class="ctl"><button class="sq" type="button"${draw.label("problemBefore")}>${draw.icon("chevron-left")}</button><span class="cnt"></span><button class="sq" type="button"${draw.label("problemAfter")}>${draw.icon("chevron-right")}</button></div></div></div>`;
  return html`${draw.heading(part.heading)}<div class="head"><p class="meter" aria-live="polite"><span class="wf"><b>${items.length}</b> ${draw.word(items.length === 1 ? "problemFound" : "problemsFound")}</span><span class="wa"><b>${left.length}</b> ${draw.word("leftOf")} ${items.length}</span></p>${toggle}</div><div class="sumbar">${count("wf", items)}${count("wa", left)}</div>${table}${see}${part.note && html`<p class="note">${draw.text(part.note)}</p>`}${list}`;
}
