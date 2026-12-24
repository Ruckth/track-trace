/** The parts of a plan. Each one also says everything as plain text, for paper and for a browser without scripts. */
import { baht, countPrice } from "../client/sums";
import { DESIGN } from "../design.generated";
import type { Drawing } from "../draw";
import { html, jsonAttribute, jsonScript, type Html } from "../html";
import type { IconName } from "../icon-names";
import { PAGE_WORDS } from "../words";
import type { ChipsPart, DecisionsPart, DesignPart, FlowPart, MergePart, MergeRule, MoneyPart, StagesPart, TechPart, TemplatePage, When, Words } from "../types";

/** What the page shows before somebody chooses: the recommended answer, or the first one. */
export function usualAnswers(page: TemplatePage): Record<string, string> {
  const part = page.parts.find(item => item.type === "decisions");
  return Object.fromEntries((part?.type === "decisions" ? part.questions : []).map(question => [question.id, (question.options.find(option => option.recommended) ?? question.options[0]).id]));
}
const fits = (when: When | undefined, answers: Record<string, string>) => !when || Object.entries(when).every(([question, answer]) => answers[question] === answer);

/** Words for the page's script, without marks. */
const forScript = (draw: Drawing, words: Words) => typeof words === "string" || !draw.two ? draw.plain(words, draw.language) : { th: draw.plain(words, "th"), en: draw.plain(words, "en") };
const group = (draw: Drawing, label: Words | undefined, buttons: readonly Html[]) => html`<span class="seg js-only" role="group"${label && draw.attributes({ "aria-label": label })}>${buttons.map((button, index) => html`<button type="button" aria-pressed="${index ? "false" : "true"}">${button}</button>`)}</span>`;

export function drawDesign(draw: Drawing, part: DesignPart) {
  draw.need("chevron-right");
  const devices = (["phone", "computer"] as const).filter(device => Object.values(part.screens).some(screen => screen.on === device));
  const words = { phone: ["phone", "showPhone"], computer: ["computer", "showComputer"] } as const;
  const fixed = /<template\b[^>]*\bdata-screen\b/i.test(part.code);
  const data = {
    size: part.size, bar: fixed || /\bbar\s*\(/.test(part.code), fixed, css: DESIGN.css, helper: DESIGN.helper,
    // A picture that is not there keeps its name, so the check can say which one.
    code: part.code.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (name: string, picture: string) => part.pictures.includes(picture) ? draw.picture(picture).src : name),
    screens: Object.fromEntries(Object.entries(part.screens).map(([id, screen]) => [id, { ...screen, name: forScript(draw, screen.name), note: forScript(draw, screen.note) }])),
    routes: part.routes.map(({ when, path }) => ({ when, path: path.map(stop => ({ ...stop, ...(stop.note ? { note: forScript(draw, stop.note) } : {}) })) })),
  };
  const usual = usualAnswers(draw.page);
  return html`<div class="head">${draw.heading(part.heading) ?? html`<span></span>`}${part.routes.length > 1 && html`<div class="sits js-only" role="group"${draw.label("whatHappens")}>${part.routes.map((route, index) => html`<button type="button" aria-pressed="${index ? "false" : "true"}">${draw.icon(route.icon)}${draw.text(route.name)}</button>`)}</div>`}</div>
<div class="live js-only"><script type="application/json">${jsonScript(data)}</script>${devices.map(device => html`<span hidden data-device="${device}">${draw.languages.map(language => words[device].map(word => html`<span lang="${language}">${PAGE_WORDS[word][language]}</span>`))}</span>`)}<div class="dwrap"><div class="devs"></div></div><div class="saybox"><div class="lead2"><div class="tl2" aria-hidden="true"></div><div class="dcap" aria-live="polite"></div><div class="ctl"><button class="sq" type="button"${draw.label("back")}>${draw.icon("chevron-left")}</button><button class="go" type="button"><span>${draw.icon("play")}${draw.word("play")}</span><span hidden>${draw.icon("pause")}${draw.word("pause")}</span><span hidden>${draw.icon("rotate-ccw")}${draw.word("playAgain")}</span></button><button class="sq" type="button"${draw.label("forward")}>${draw.icon("chevron-right")}</button><button class="sq other" type="button"><span data-to="phone">${draw.icon("smartphone")}<span class="vh">${draw.word("showPhone")}</span></span><span data-to="computer">${draw.icon("monitor")}<span class="vh">${draw.word("showComputer")}</span></span></button></div></div><ol class="walk"${devices.length > 1 && html` hidden`}></ol></div><div class="strip"${devices.length < 2 && html` hidden`}></div></div>
<div class="plain">${part.routes.filter((route, index) => !index || fits(route.when, usual)).map(route => html`<h3>${draw.text(route.name)}</h3><ol>${route.path.filter(stop => fits(part.screens[stop.id].when, usual)).map(stop => html`<li><b>${draw.text(part.screens[stop.id].name)}</b> ${draw.text(stop.note ?? part.screens[stop.id].note)}</li>`)}</ol>`)}</div>
<p class="samples">${draw.word("designOnly")}</p>`;
}

export function drawDecisions(draw: Drawing, part: DecisionsPart) {
  return html`${draw.heading(part.heading)}<div class="asks" style="--q:${Math.min(part.questions.length, 4)};--q3:${Math.min(part.questions.length, 3)}" data-defaults='${jsonAttribute(usualAnswers(draw.page))}'>${part.questions.map(question => html`<fieldset data-question="${question.id}"${question.show && html` data-show="${question.show}"`}><legend>${draw.text(question.prompt)}</legend><div class="tiles" style="--t:${question.options.length === 3 ? 3 : 2}">${question.options.map(option => html`<label class="tile"><input type="radio" name="${question.id}" value="${option.id}">${
    option.colour ? html`<i class="swt" style="background:${option.colour}"></i>` : option.icon && draw.icon(option.icon)}<span>${draw.text(option.label)}</span>${option.hint && html`<small>${draw.text(option.hint)}</small>`}${option.recommended && html`<span class="rec">${draw.word("recommended")}</span>`}</label>`)}<label class="tile unsure"><input type="radio" name="${question.id}" value="unsure"><span>${draw.word("unsure")}</span></label></div></fieldset>`)}</div><p class="samples js-only">${draw.word("onlyPreview")}</p>`;
}

const RULES: Record<MergeRule, { word: "moves" | "addFirst" | "staysBehind"; icon: IconName }> = {
  moves: { word: "moves", icon: "circle-check" }, first: { word: "addFirst", icon: "clock" }, stays: { word: "staysBehind", icon: "circle-slash" },
};
export function drawMerge(draw: Drawing, part: MergePart) {
  const side = (key: "from" | "to", items: Html) => {
    const now = part[key], then = part.after?.[key] ?? now, words = (name: string, value: typeof now) => html`<div class="${name}"><b>${draw.text(value.name)}</b>${value.note && html`<small>${draw.text(value.note)}</small>`}</div>`;
    return html`<div class="side1 ${key}">${words("was", now)}${words("then", then)}<ul>${items}</ul></div>`;
  };
  return html`<div class="head">${draw.heading(part.heading) ?? html`<span></span>`}${group(draw, undefined, [draw.word("before"), draw.word("after")])}</div><div class="mvs">${
    side("from", html`${part.items.map(item => html`<li class="mv">${draw.text(item)}</li>`)}`)}<span class="mvi">${draw.icon("arrow-right")}</span>${side("to", html`${part.has.map(item => html`<li>${draw.text(item)}</li>`)}`)}</div>${
    !!part.rules.length && html`<dl class="mvr">${part.rules.map(rule => html`<div class="${rule.do}"><dt>${draw.icon(RULES[rule.do].icon)}${draw.word(RULES[rule.do].word)}</dt><dd>${draw.text(rule.what)}</dd></div>`)}</dl>`}`;
}

export function drawFlow(draw: Drawing, part: FlowPart) {
  const order = new Map(part.nodes.map((node, index) => [node.id, index])), step = (id: string) => part.nodes[order.get(id)!];
  const data = { at: part.nodes.map(node => node.lane), routes: part.routes.map(route => ({ path: route.path.map(id => order.get(id)!), when: route.when })) };
  return html`<div class="head">${draw.heading(part.heading) ?? html`<span></span>`}${part.routes.length > 1 && group(draw, PAGE_WORDS.whatHappens, part.routes.map(route => draw.text(route.label)))}</div>
<div class="js-only"><div class="flow" data-flow='${jsonAttribute(data)}'>${part.lanes.map(lane => html`<div class="lane">${draw.text(lane)}</div>`)}${part.nodes.map(node => html`<button class="nd" type="button"><span>${draw.icon(node.icon)}</span><span>${draw.text(node.label)}</span></button>`)}</div><div class="notes" hidden>${part.nodes.map(node => html`<p><b>${draw.text(node.label)}</b> ${draw.text(node.note)}</p>`)}${part.routes.map(route => html`<p>${route.back && draw.text(route.back)}</p>`)}</div><div class="lead2"><p class="say2" aria-live="polite"></p><button class="go quiet again" type="button">${draw.icon("rotate-ccw")}${draw.word("playAgain")}</button></div></div>
<div class="plain">${part.routes.map(route => html`${part.routes.length > 1 && html`<h3>${draw.text(route.label)}</h3>`}<ol>${route.path.map((id, at) => {
    const node = step(id), back = at > 0 && order.get(id)! < order.get(route.path[at - 1])!;
    return html`<li><b>${draw.text(node.label)}</b> (${draw.text(part.lanes[node.lane])}) ${draw.text(back && route.back ? route.back : node.note)}</li>`;
  })}</ol>`)}</div>`;
}

export function drawStages(draw: Drawing, part: StagesPart) {
  return html`${draw.heading(part.heading)}<div class="path js-only" style="--n:${part.items.length};--at:0">${part.items.map((item, index) => html`<button class="stp" type="button" aria-pressed="${index ? "false" : "true"}"><span>${draw.icon(item.icon)}</span><span>${draw.text(item.title)}</span></button>`)}</div><div class="gets">${part.items.map((item, index) => html`<div${!index && html` class="now"`}><h3 class="plain">${index + 1}. ${draw.text(item.title)}</h3><p>${draw.text(item.get)}</p><p class="res">${draw.icon("flag")}<span>${draw.word("doneWhen")}: ${draw.text(item.done)}</span></p></div>`)}</div>`;
}

export function drawMoney(draw: Drawing, part: MoneyPart) {
  const most = Math.max(1, ...part.items.map(item => item.price)), usual = usualAnswers(draw.page), on = (item: MoneyPart["items"][number]) => item.when ? fits(item.when, usual) : item.fixed || item.on;
  const sum = countPrice(part.items.filter(on), part.vat, part.pay.map(item => item.share));
  const line = (key: "work" | "tax" | "month" | "year", name: Html) => html`<p class="sum1" data-line="${key}"${(key === "month" || key === "year") && !sum[key] && html` hidden`}><span>${name}</span><span>${baht(sum[key])}</span></p>`;
  const per = { month: "perMonth", year: "perYear" } as const, plainVat = part.vat ? html`, ${draw.word("beforeVat")}` : html``;
  return html`<div class="head">${draw.heading(part.heading)}${part.note && html`<span class="note">${draw.text(part.note)}</span>`}</div><div class="price"><div>${part.items.map(item => html`<label class="it${!on(item) && " off"}" data-id="${item.id}" data-price="${item.price}"${item.per && html` data-per="${item.per}"`}${item.when && html` data-when='${jsonAttribute(item.when)}'${!on(item) && html` hidden`}`}>${draw.icon(item.icon)}<span><b>${draw.text(item.label)}</b>${item.hint && html`<small>${draw.text(item.hint)}</small>`}</span><span class="amt">${baht(item.price * 100)}${item.per && html`<small>${draw.word(per[item.per])}</small>`}</span>${
    item.fixed || item.when ? html`<span class="fix">${draw.icon(item.fixed ? "lock" : "circle-check")}<span class="vh">${draw.word("included")}</span></span>` : html`<input type="checkbox" role="switch"${item.on && html` checked`}>`}<i class="barr" style="width:${Math.round(item.price / most * 1000) / 10}%"></i></label>`)}</div><div class="tot" data-sum='${jsonAttribute({ vat: part.vat, shares: part.pay.map(item => item.share) })}'><p class="tn">${draw.word(part.vat ? "total" : "totalPlain")}</p><p class="bigp" aria-live="polite">${baht(sum.total)}</p>${!!part.vat && html`${line("work", draw.word("work"))}${line("tax", html`VAT ${part.vat}%`)}`}${line("month", html`${draw.word("everyMonth")}${plainVat}`)}${line("year", html`${draw.word("everyYear")}${plainVat}`)}${
    !!part.pay.length && html`<div class="pays">${part.pay.map((item, index) => html`<div style="--s:${item.share}"><b>${baht(sum.parts[index])}</b>${item.share}% · ${draw.text(item.label)}</div>`)}</div>`}</div></div>`;
}

export function drawChips(draw: Drawing, part: ChipsPart) {
  return html`${draw.heading(part.heading)}<ul class="chips">${part.items.map(item => html`<li>${draw.icon(item.icon)}<span>${draw.text(item.label)}</span></li>`)}</ul>`;
}

export function drawTech(draw: Drawing, part: TechPart) {
  return html`<details class="tech"><summary>${draw.icon("wrench")}<span>${part.heading ? draw.text(part.heading) : draw.word("details")}</span>${draw.icon("chevron-down")}</summary><dl>${part.rows.map(row => html`<div><dt>${draw.text(row.what)}</dt><dd>${draw.text(row.how)}</dd></div>`)}</dl></details>`;
}
