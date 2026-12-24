/** Match: how many agree, every row that does not, and the ones that agree folded away. Complete without a script. */
import type { Drawing } from "../draw";
import { html } from "../html";
import { baht, countMatch, kindOf, type BadRow } from "../match";
import type { MatchPart, MatchRow, MatchSide, Words } from "../types";
import { pageDate } from "../words";

/** So many wrong rows show at once, and so many rows get a mark of their own in the strip. */
const OPEN = 10, MARKS = 60;

export function drawMatch(draw: Drawing, part: MatchPart) {
  const { sides, here, there, fix, read } = part, { good, bad, same, of, totals, apart } = countMatch(part);
  const name = (row: MatchRow, side: 1 | 2) => html`<span class="nb">${row[side]?.[1] || row[0]}</span>`;
  const sum = (side: MatchSide | null) => side ? html`<b>${baht(side[0])}</b>` : html`<b><span aria-hidden="true">–</span><span class="vh">${draw.word("nothingThere")}</span></b>`;
  const line = (row: MatchRow, side: 1 | 2) => html`<div class="${row[side] ? "row" : "row none"}"><span><span class="who2">${draw.text(sides[side - 1])}</span> ${row[side] ? name(row, side) : draw.word("nothingThere")}</span>${sum(row[side])}</div>`;
  const why = ({ row, kind, apart }: BadRow): { what: ReturnType<typeof html>; next?: Words } => kind === "amount" ? { what: html`${draw.word("differsBy")} ${baht(apart)}`, next: fix.amount }
    : kind === "twice" ? { what: html`${([1, 2] as const).filter(side => (row[side]?.[3] ?? 1) > 1).map(side => html`${draw.count("timesIn", row[side]![3]!)} ${draw.text(sides[side - 1])} `)}`, next: fix.twice }
      : { what: html`${draw.word("onlyIn")} ${draw.text(sides[kind === "here" ? 0 : 1])}`, next: fix.missing };
  const wrong = (item: BadRow) => { const { what, next } = why(item); return html`<li>${line(item.row, 1)}${line(item.row, 2)}<p><b>${what}</b>${next && html` · ${draw.text(next)}`}</p></li>`; };
  const notes = ([, a, b]: MatchRow) => { const both = [a?.[2], b?.[2]].filter(Boolean); return [...new Set(both)].join(" → "); };
  const agreed = (row: MatchRow) => { const more = [row[2]?.[1], notes(row)].filter(Boolean).join(" · "); return html`<li><span><span class="nb">${row[1]?.[1] || row[0]}</span>${more && html`<small>${more}</small>`}</span><b>${baht(row[1]![0])}</b>${draw.icon("check")}</li>`; };
  const marks = of <= MARKS ? html`<div class="marks" aria-hidden="true">${read.rows.map(row => html`<i${kindOf(row) !== "same" && html` class="unlike"`}></i>`)}</div>`
    : html`<div class="marks" aria-hidden="true">${!!same && html`<i style="flex-grow:${same}"></i>`}${!!bad.length && html`<i class="unlike" style="flex-grow:${bad.length}"></i>`}</div>`;
  const left = ([here, there] as const).flatMap(({ skip }, index) => read.skipped[index] ? [html`<li>${draw.word("notCounted")} ${draw.text(sides[index])} ${draw.count("rows", read.skipped[index])}${skip && html` (${[...new Set(Object.values(skip).flat())].join(", ")})`}</li>`] : []);
  return html`${draw.heading(part.heading)}<div class="score ${bad.length ? "unlike" : "alike"}"><strong>${same}/${of}</strong><div><b>${bad.length ? html`${draw.word("differsBy")} ${baht(apart)}` : html`${draw.word("agrees")} ${baht(totals[0])}`}</b>${!!bad.length && html`<span><span class="nb">${draw.text(sides[0])} ${baht(totals[0])}</span> <span class="nb">${draw.text(sides[1])} ${baht(totals[1])}</span></span>`}</div></div>${marks}${
    !!bad.length && html`<ul class="wrongs">${bad.slice(0, OPEN).map(wrong)}</ul>`}${bad.length > OPEN && html`<details class="fold"><summary>${draw.count("moreRows", bad.length - OPEN)}${draw.icon("chevron-down")}</summary><ul class="wrongs">${bad.slice(OPEN).map(wrong)}</ul></details>`}${
    good.length ? html`<details class="fold"><summary>${draw.count("seeSame", good.length)}${draw.icon("chevron-down")}</summary><ul class="goods">${good.map(agreed)}</ul></details>` : !!same && html`<p class="note">${draw.count("tooMany", same)}</p>`}<ul class="about">${left}<li>${draw.word("filesFrom")} ${draw.languages.map(language => draw.two ? html`<span lang="${language}">${pageDate(read.date, language)}</span>` : pageDate(read.date, language))}</li></ul>`;
}
