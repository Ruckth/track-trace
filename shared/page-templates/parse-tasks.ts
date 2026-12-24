/** What is left: tasks in their order, who does them, and the points where somebody has to say yes. */
import { suggestion } from "../ticket-steps";
import { TEMPLATE_LIMITS as LIMIT } from "./limits";
import { shortName, type PlanReader } from "./parse-plan";
import { findCircle, GATE_ANSWERS, isAnswered, isGate } from "./tasks";
import type { GateAnswer, GateItem, SubTask, TaskItem, TasksPart } from "./types";

type Fields = Record<string, unknown>;

/** The steps of a Ticket this follows, as in `./ticket steps`. The command fills in what is done, so it may be left out here. */
function follows(check: PlanReader, at: string, { step }: Fields) {
  if (step !== undefined && (typeof step !== "string" || !/^\S{1,120}$/.test(step))) check.fail(`${at}.step`, 'must be a part, a kind or one step of the Ticket, for example "receipt" or "receipt.test"');
  return step !== undefined;
}

/** Yes or no, or a number out of `of`. */
function subTask(check: PlanReader, at: string, value: unknown): SubTask {
  const item = check.fields(at, value, ["what", "done", "of", "note", "step"]), what = { what: check.words(`${at}.what`, item.what, LIMIT.taskSub), ...check.optional(at, item, { note: LIMIT.taskSub }) };
  if (typeof item.done !== "number") {
    if (item.of !== undefined) check.fail(`${at}.done`, 'must be a number, because "of" is one');
    return { ...what, done: follows(check, at, item) && item.done === undefined ? false : check.flag(`${at}.done`, item.done) };
  }
  follows(check, at, item);
  const done = check.number(`${at}.done`, item.done), of = item.of === undefined ? 0 : check.number(`${at}.of`, item.of, { min: 1 });
  if (item.of === undefined) check.fail(`${at}.of`, "is missing. Say out of how many");
  else if (done > of) check.fail(`${at}.done`, `is ${done} of ${of}`);
  return { ...what, done, of };
}

function gate(check: PlanReader, at: string, value: Fields): GateItem {
  const item = check.fields(at, value, ["gate", ...GATE_ANSWERS, "open"]);
  const answers = Object.fromEntries(GATE_ANSWERS.flatMap((name): [string, GateAnswer][] => {
    const given = item[name], idea = !!given && typeof given === "object" && "idea" in given;
    if (given === undefined) return [];
    const words = idea ? check.fields(`${at}.${name}`, given, ["idea"]).idea : given;
    return [[name, { words: check.words(idea ? `${at}.${name}.idea` : `${at}.${name}`, words, LIMIT.gateAnswer), idea }]];
  }));
  if (item.back === undefined) check.warn(at, 'has no "back". How do people go back when it goes wrong?');
  return { gate: check.words(`${at}.gate`, item.gate, LIMIT.gate), ...answers, open: item.open === undefined ? false : check.flag(`${at}.open`, item.open) };
}

function task(check: PlanReader, at: string, value: unknown, ids: Set<string>): TaskItem {
  const item = check.fields(at, value, ["id", "title", "who", "doneWhen", "done", "after", "sub", "say", "step"]);
  follows(check, at, item);
  const say = item.say === undefined ? undefined : check.fields(`${at}.say`, item.say, ["to", "text"]);
  return {
    id: shortName(check, `${at}.id`, item.id, ids), title: check.words(`${at}.title`, item.title, LIMIT.taskTitle),
    who: item.who === undefined ? [] : check.list(`${at}.who`, item.who, { max: LIMIT.taskPeople }, (name, place) => check.words(place, name, LIMIT.person)),
    ...check.optional(at, item, { doneWhen: LIMIT.taskDoneWhen }), done: item.done === undefined ? false : check.flag(`${at}.done`, item.done),
    after: item.after === undefined ? [] : check.list(`${at}.after`, item.after, { max: LIMIT.tasks }, name => String(name)).filter((name, index, all) => all.indexOf(name) === index),
    sub: item.sub === undefined ? [] : check.list(`${at}.sub`, item.sub, { max: LIMIT.taskSubs }, (sub, place) => subTask(check, place, sub)),
    ...(say ? { say: { to: check.words(`${at}.say.to`, say.to, LIMIT.person), text: check.words(`${at}.say.text`, say.text, LIMIT.taskMessage) } } : {}),
  };
}

export function readTasks(check: PlanReader, at: string, input: Fields): Omit<TasksPart, "type" | "heading"> {
  const ids = new Set<string>(), place = (item: TaskItem | GateItem) => `${at}.items[${items.indexOf(item)}]`;
  const items = check.list(`${at}.items`, input.items, { min: 2, max: LIMIT.tasks }, (value, where) => value && typeof value === "object" && "gate" in value ? gate(check, where, value as Fields) : task(check, where, value, ids));
  const given = Array.isArray(input.items) ? input.items as unknown[] : [], stepOf = (item: TaskItem) => { const step = (given[items.indexOf(item)] as Fields | undefined)?.step; return typeof step === "string" ? step : undefined; };
  /** Where that comes from, when nobody wrote it in the file. */
  const says = (item: TaskItem) => stepOf(item) ? ` (from the step "${stepOf(item)}" of the Ticket)` : "";
  const tasks = items.filter((item): item is TaskItem => !isGate(item)), gates = items.filter(isGate);
  if (gates.length > LIMIT.gates) check.fail(`${at}.items`, `has ${gates.length} gates; the limit is ${LIMIT.gates}`);
  const find = (id: string) => tasks.find(item => item.id === id), gatesBefore = (item: TaskItem | GateItem) => items.slice(0, items.indexOf(item)).filter(isGate);
  for (const item of tasks) item.after.forEach((id, index) => {
    const first = find(id), where = `${place(item)}.after[${index}]`;
    if (!first) check.fail(where, `"${id}" is not one of the tasks.${suggestion(id, tasks.map(other => other.id))}`);
    else if (gatesBefore(first).length > gatesBefore(item).length) check.fail(where, `waits for "${id}", which comes after the gate`);
    // The steps of a Ticket may be finished in another order, and one can wait for somebody's look. That is no mistake in this file.
    else if (item.done && !first.done && (stepOf(item) || stepOf(first))) check.warn(place(item), `is done, but "${id}" is not${says(first)}. The page shows both that way`);
    else if (item.done && !first.done) check.fail(place(item), `is done, but "${id}" is not. Which one is right?`);
  });
  for (const item of tasks) if (item.done) item.sub.forEach(({ done, of }, index) => {
    if (done === true || of !== undefined && done === of) return;
    const problem = `is not finished, but its task is done${says(item)}, and the page folds a finished task away`, steps = stepOf(item) || (given[items.indexOf(item)] as { sub: Fields[] }).sub[index].step;
    if (steps) check.warn(`${place(item)}.sub[${index}]`, problem); else check.fail(`${place(item)}.sub[${index}]`, `${problem}. Which one is right?`);
  });
  const circle = findCircle(tasks);
  if (circle) check.fail(`${place(find(circle[0])!)}.after`, `goes in a circle: ${circle.join(" → ")}`);
  for (const item of gates) if (item.open) {
    const answer = GATE_ANSWERS.find(name => !isAnswered(item, name)), before = items.slice(0, items.indexOf(item)), left = before.find(other => isGate(other) ? !other.open : !other.done);
    if (answer) check.fail(place(item), `cannot be open: "${answer}" is ${item[answer] ? "only an idea" : "not there"}`);
    if (left) check.fail(place(item), `cannot be open: ${isGate(left) ? "the gate before it is not" : `"${left.id}" is not done${says(left)}`}`);
  }
  let closed = false;
  for (const item of items) {
    if (isGate(item)) { closed ||= !item.open; continue; }
    if (item.done && closed) check.warn(place(item), 'is done, but the gate before it is not open. Did somebody say yes? Then write "open": true');
    const waits = closed || item.after.some(id => !find(id)?.done);
    if (item.say && !item.done && waits) check.warn(`${place(item)}.say`, "does not show yet: the message comes with the task once it can start");
    if (item.done || waits) continue;
    const missing = [!item.who.length && '"who"', !item.doneWhen && '"doneWhen"'].filter(Boolean);
    if (missing.length) check.warn(place(item), `can start now, but has no ${missing.join(" and no ")}`);
  }
  return { items };
}
