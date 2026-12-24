/** What is left, as one road: finished work folds away, what can start now comes first, and a gate says what is missing for a yes. */
import type { Drawing } from "../draw";
import { html, type Html } from "../html";
import type { IconName } from "../icon-names";
import { countTasks, GATE_ANSWERS, isAnswered, type GateState, type TaskHead, type TaskState } from "../tasks";
import type { GateItem, SubTask, TaskItem, TasksPart, Words } from "../types";
import type { PageWord } from "../words";

const GATE: Record<(typeof GATE_ANSWERS)[number], { word: PageWord; icon: IconName }> = {
  decides: { word: "whoSaysYes", icon: "user-check" }, stop: { word: "whenStop", icon: "hand" }, back: { word: "howBack", icon: "rotate-ccw" },
};
/** LINE opens its list of chats with this text in the box. Nothing is sent until the person chooses one. */
const lineLink = (text: string) => `https://line.me/R/share?text=${encodeURIComponent(text)}`;

function head(draw: Drawing, now: TaskHead) {
  const [icon, title, more] = now.state === "notReady" ? ["circle-dashed", draw.word("notReady"), draw.count("leftBefore", now.tasks, now.answers)] as const
    : now.state === "ready" ? ["circle-check", draw.word("ready"), draw.word("yesNow")] as const
      : now.state === "left" ? ["circle-dashed", draw.count("leftOf", now.tasks, now.of), undefined] as const : ["circle-check", draw.word("allDone"), undefined] as const;
  return html`<div class="how${icon === "circle-check" && " ready"}">${draw.icon(icon)}<b>${title}</b>${more && html`<span>${more}</span>`}</div>`;
}

/** A Thai vowel can stand before its letter, and alone it says nothing. */
const initial = (name: string) => [...name.replace(/^[\u0e40-\u0e44\s]+/, "")][0] ?? "";
const people = (draw: Drawing, who: readonly Words[]) => !!who.length && html`<span class="who"><span class="avs" aria-hidden="true">${who.map(name => html`<i>${typeof name === "string" || !draw.two ? initial(draw.plain(name, draw.language)) : draw.perLanguage(language => html`${initial(draw.plain(name, language))}`)}</i>`)}</span><span>${who.map((name, index) => html`${index > 0 && ", "}${draw.text(name)}`)}</span></span>`;
const until = (draw: Drawing, task: TaskItem) => task.doneWhen && html`<p class="until">${draw.word("doneWhen")}: ${draw.text(task.doneWhen)}</p>`;

function subs(draw: Drawing, list: readonly SubTask[]) {
  const all = ({ done, of }: SubTask) => done === true || done === of;
  return !!list.length && html`<ul class="sub">${list.map(item => html`<li${all(item) && html` class="yes"`}>${draw.icon(all(item) ? "circle-check" : "circle")}<div>${draw.text(item.what)}${item.of !== undefined && !all(item) && html` <span class="so-far">${draw.count("partLeft", item.of - Number(item.done), item.of)}</span><span class="bar"><i style="width:${Math.round(Number(item.done) / item.of * 1000) / 10}%"></i></span>`}<span class="vh"> (${draw.word(all(item) ? "done" : "notDone")})</span>${item.note && html`<small>${draw.text(item.note)}</small>`}</div></li>`)}</ul>`;
}

/** A message as it is sent: line breaks stay, and there are no marks. */
function message(draw: Drawing, { to, text }: NonNullable<TaskItem["say"]>) {
  const each = (show: (words: string) => Html) => typeof text === "string" || !draw.two ? show(draw.plain(text, draw.language)) : draw.perLanguage(language => show(draw.plain(text, language)));
  return html`<div class="tell">${each(words => html`<a class="go send" href="${lineLink(words)}" target="_blank" rel="noopener noreferrer">${draw.icon("message-circle")}<span>${draw.word("sendLine")} ${draw.text(to)}</span></a>`)}<button class="go copy js-only" type="button">${draw.icon("copy")}<span>${draw.word("copyFor")} ${draw.text(to)}</span></button></div><p class="said" role="status"><span class="yes" hidden>${draw.word("copied")}</span><span class="no" hidden>${draw.word("copyByHand")}</span></p><details class="fold"><summary>${draw.word("seeMessage")}${draw.icon("chevron-down")}</summary><p class="msg">${each(words => html`${words}`)}</p></details>`;
}

const card = (draw: Drawing, { task }: TaskState) => html`<div class="card">${people(draw, task.who)}<b>${draw.text(task.title)}</b>${until(draw, task)}${subs(draw, task.sub)}${task.say && message(draw, task.say)}</div>`;

const waiting = (draw: Drawing, { task, waitsFor }: TaskState) => html`<li class="wait"><span class="dot">${draw.icon("clock")}</span><h3><span>${draw.text(task.title)}</span>${people(draw, task.who)}</h3><p class="until">${waitsFor ? draw.count("waitsFor", waitsFor) : draw.word("waitsYes")}</p>${until(draw, task)}${subs(draw, task.sub)}</li>`;

function gate(draw: Drawing, { gate, missing, state }: GateState) {
  const answer = (name: (typeof GATE_ANSWERS)[number], given = gate[name]) => html`<div class="${isAnswered(gate, name) ? "yes" : "no"}"><b>${draw.icon(GATE[name].icon)}${draw.word(GATE[name].word)}</b><p>${given ? html`${given.idea && html`${draw.word("idea")} `}${draw.text(given.words)}` : draw.word("noAnswer")}</p></div>`;
  return html`<li class="gate${state === "ready" && " ready"}"><span class="dot">${draw.icon(state === "ready" ? "check" : "lock")}</span><h3><span>${draw.text(gate.gate)}</span><span class="tag ${missing ? "no" : "yes"}">${missing ? draw.count("answersMissing", missing) : draw.word("allAnswers")}</span></h3><div class="three">${GATE_ANSWERS.map(name => answer(name))}</div></li>`;
}

export function drawTasks(draw: Drawing, part: TasksPart) {
  const { rows, head: how } = countTasks(part), done = rows.filter(row => row.state === "done" || row.state === "open"), finished = done.filter(row => row.state === "done").length, now = rows.filter((row): row is TaskState => row.state === "now");
  const title = (row: TaskState | GateState): TaskItem["title"] | GateItem["gate"] => "gate" in row ? row.gate.gate : row.task.title;
  // An open gate stands between them, but it is a yes and not a task.
  const passed = html`<ul>${done.map(row => html`<li>${draw.text(title(row))}</li>`)}</ul>`;
  return html`${draw.heading(part.heading)}${head(draw, how)}<ol class="road">${!!done.length && html`<li class="done"><span class="dot">${draw.icon("check")}</span>${finished ? html`<details class="fold"><summary>${draw.count("finished", finished)}${draw.icon("chevron-down")}</summary>${passed}</details>` : passed}</li>`}${
    !!now.length && html`<li class="now"><span class="dot">${draw.icon("flag")}</span><h3>${draw.word("canStart")}</h3><div class="cards">${now.map(row => card(draw, row))}</div></li>`}${
    rows.map(row => "gate" in row ? row.state !== "open" && gate(draw, row) : row.state === "waiting" && waiting(draw, row))}</ol>`;
}
