import assert from "node:assert/strict";
import test from "node:test";
import { chatDays, type Entry } from "../src/features/tickets/chat/items";
import { progressLines, type ProgressChange } from "../src/features/tickets/chat/progress";

const at = (time: string, day = 4) => new Date(`2026-05-0${day}T${time}`).getTime();
const said = (id: string, role: Entry["role"], when: number, more: Partial<Entry> = {}): Entry => ({ id, role, at: when, ...more });
/** One word per item: a bubble with its first and last mark, or what stands between. */
const shape = (...args: Parameters<typeof chatDays>) => chatDays(...args).map(day => day.items.map(item => item.kind === "message"
  ? `${item.first ? "<" : ""}${item.id}${item.last ? ">" : ""}` : item.kind === "new" ? "new" : item.line.word));

test("messages of one side join within five minutes, and not a second later", () => {
  assert.deepEqual(shape([said("a", "staff", at("10:00:00")), said("b", "staff", at("10:05:00")), said("c", "staff", at("10:10:01"))], [], { mine: "customer" }), [["<a", "b>", "<c>"]]);
  assert.deepEqual(shape([said("a", "staff", at("10:00:00")), said("b", "customer", at("10:00:10")), said("c", "staff", at("10:00:20"))], [], { mine: "customer" }), [["<a>", "<b>", "<c>"]]);
});

test("midnight, another name, a message on its way and a progress line end a group", () => {
  assert.deepEqual(shape([said("a", "staff", at("23:59:00")), said("b", "staff", at("00:01:00", 5))], [], { mine: "customer" }), [["<a>"], ["<b>"]]);
  assert.deepEqual(shape([said("a", "staff", at("10:00:00"), { name: "key" }), said("b", "staff", at("10:01:00"))], [], { mine: "staff" }), [["<a>", "<b>"]]);
  assert.deepEqual(shape([said("a", "customer", at("10:00:00"), { open: true }), said("b", "customer", at("10:01:00"), { open: true })], [], { mine: "customer" }), [["<a>", "<b>"]]);
  // A long text goes as several messages of one Send.
  assert.deepEqual(shape([said("a", "customer", at("10:00:00"), { open: true, request: "r" }), said("b", "customer", at("10:00:00"), { open: true, request: "r" }), said("c", "customer", at("10:00:00"), { open: true, request: "s" })], [], { mine: "customer" }), [["<a", "b>", "<c>"]]);
  assert.deepEqual(shape([said("a", "customer", at("10:00:00")), said("b", "customer", at("10:01:00"), { open: true })], [], { mine: "customer" }), [["<a", "b>"]]);
  // Photos stand apart while they upload, so the message before them keeps its time.
  const upload = {} as Entry["upload"];
  assert.deepEqual(shape([said("a", "customer", at("10:00:00")), said("b", "customer", at("10:01:00"), { open: true, upload })], [], { mine: "customer" }), [["<a>", "<b>"]]);
  assert.deepEqual(shape([said("a", "staff", at("10:00:00")), said("b", "staff", at("10:02:00"))], [{ id: "p", word: "started", at: at("10:01:00") }], { mine: "customer" }), [["<a>", "started", "<b>"]]);
});

test("a message on its way stays last, also with a clock that runs behind", () => {
  assert.deepEqual(shape([said("a", "staff", at("10:00:00", 5)), said("b", "customer", at("09:00:00"), { open: true })],
    [{ id: "p", word: "started", at: at("11:00:00", 5) }], { mine: "customer" }), [["<a>", "<b>", "started"]]);
});

test("the New line stands above the first message of the other side since then, once", () => {
  const entries = [said("a", "staff", at("10:00:00")), said("b", "customer", at("10:01:00")), said("c", "staff", at("10:02:00")), said("d", "staff", at("10:03:00"))];
  assert.deepEqual(shape(entries, [], { mine: "customer", newFrom: at("10:00:30") }), [["<a>", "<b>", "new", "<c", "d>"]]);
  assert.deepEqual(shape(entries, [], { mine: "customer", newFrom: at("10:03:00") }), [["<a>", "<b>", "<c>", "new", "<d>"]]);
  assert.deepEqual(shape(entries, [], { mine: "customer", newFrom: at("11:00:00") }), [["<a>", "<b>", "<c", "d>"]]);
});

const change = (status: ProgressChange["status"], by: ProgressChange["by"], when: number) => ({ id: `${status}${when}`, at: when, status, by }) as ProgressChange;
test("progress says started once, fixed, and who said it is not", () => {
  // The server gives the newest first.
  const words = (...args: Parameters<typeof progressLines>) => progressLines(...args).map(line => line.word);
  assert.deepEqual(words([change("in_progress", "team", 2), change("acknowledged", "team", 1)], {}), ["started"]);
  assert.deepEqual(words([change("done", "team", 3), change("in_progress", "team", 2)], { confirmed: true }), ["started", "fixed", "saidFixed"]);
  assert.deepEqual(words([change("done", "team", 5), change("in_progress", "team", 4), change("in_progress", "customer", 3), change("done", "team", 2), change("acknowledged", "team", 1)], {}),
    ["started", "fixed", "notFixed", "fixed"]);
  // The team opened it again by itself, and began anew.
  assert.deepEqual(words([change("in_progress", "team", 3), change("done", "team", 2), change("in_progress", "team", 1)], {}), ["started", "fixed", "started"]);
  assert.deepEqual(words([change("done", "team", 3), change("in_progress", "team", 2)], { since: 3 }), ["fixed"]);
  assert.deepEqual(words([], {}), []);
});

test("a line without a time ends the last day", () => {
  const days = chatDays([said("a", "staff", at("10:00:00")), said("b", "customer", at("10:00:00", 5))], [{ id: "f", word: "fixed", at: at("12:00:00", 5) }, { id: "confirmed", word: "saidFixed" }], { mine: "customer" });
  assert.deepEqual(days.map(day => day.items.length), [1, 3]);
  assert.ok(days.every(day => Number.isFinite(day.start)));
});
