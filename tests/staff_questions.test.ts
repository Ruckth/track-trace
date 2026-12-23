import assert from "node:assert/strict";
import test from "node:test";
import { answersData } from "../shared/customer-asks";
import { neededByLabel } from "../src/features/questions/needed-by";
import {
  editorContent, editorReducer, emptyContent, endOfDay, isBlank, neededByChoice, savePayload,
  type EditorAction, type EditorContent,
} from "../src/features/questions/question-editor-model";
import { QuestionDraftStore, type SaveArgs } from "../src/features/questions/question-editor-store";
import { staffQuestionCopy } from "../src/features/questions/staff-question-copy";
import { inboxTickets } from "../src/features/tickets/inbox-tickets";

const run = (content: EditorContent, ...actions: EditorAction[]) => actions.reduce(editorReducer, content);

test("the inbox shows a Ticket once, for its unread reasons or its newest one", () => {
  const items = [
    { id: 1, ticketId: "a", read: false }, { id: 2, ticketId: "b", read: true },
    { id: 3, ticketId: "a", read: true }, { id: 4, ticketId: "a", read: false }, { id: 5, ticketId: "b", read: true },
  ];
  assert.deepEqual(inboxTickets(items).map(ticket => [ticket.newest.id, ticket.unread.map(item => item.id), ticket.reasons.map(item => item.id)]),
    [[1, [1, 4], [1, 4]], [2, [], [2]]]);
});

test("a new set is blank until something is chosen or typed", () => {
  const content = emptyContent();
  assert.equal(isBlank(content), true);
  assert.equal(content.questions[0].options.length, 2);
  for (const action of [
    { type: "title", title: "Receipts" }, { type: "prompt", index: 0, prompt: "Which?" }, { type: "answer", index: 0, answer: "text" },
    { type: "required", index: 0, required: false }, { type: "neededBy", neededBy: 5 }, { type: "label", index: 0, option: 0, label: "A" },
  ] satisfies EditorAction[]) assert.equal(isBlank(run(content, action)), false, action.type);
});

test("questions are added, moved and deleted with ids that are never shared", () => {
  let content = run(emptyContent(), { type: "prompt", index: 0, prompt: "one" }, { type: "add" }, { type: "prompt", index: 1, prompt: "two" }, { type: "add" }, { type: "prompt", index: 2, prompt: "three" });
  const prompts = () => content.questions.map(question => question.prompt);
  content = run(content, { type: "move", index: 2, by: -1 });
  assert.deepEqual(prompts(), ["one", "three", "two"]);
  assert.equal(run(content, { type: "move", index: 0, by: -1 }), content, "the ends stay put");
  content = run(content, { type: "delete", index: 0 }, { type: "add" });
  assert.deepEqual(prompts(), ["three", "two", ""]);
  assert.equal(new Set(content.questions.map(question => question.id)).size, 3);
  const last = run(emptyContent(), { type: "delete", index: 0 });
  assert.equal(last.questions.length, 1, "the last question stays");
  for (let i = 0; i < 20; i++) content = run(content, { type: "add" });
  assert.equal(content.questions.length, 10);
});

test("options stay between two and six and one recommendation stands for pick one", () => {
  let content = emptyContent();
  for (let i = 0; i < 9; i++) content = run(content, { type: "addOption", index: 0 });
  assert.equal(content.questions[0].options.length, 6);
  content = run(content, { type: "recommend", index: 0, option: 0 }, { type: "recommend", index: 0, option: 1 });
  assert.deepEqual(content.questions[0].options.map(option => option.recommended), [undefined, true, undefined, undefined, undefined, undefined]);
  content = run(content, { type: "answer", index: 0, answer: "many" }, { type: "recommend", index: 0, option: 2 });
  assert.equal(content.questions[0].options.filter(option => option.recommended).length, 2);
  for (let i = 0; i < 9; i++) content = run(content, { type: "removeOption", index: 0, option: 0 });
  assert.equal(content.questions[0].options.length, 2);
  content = run(content, { type: "hint", index: 0, option: 0, hint: "why" }, { type: "hint", index: 0, option: 0, hint: "" },
    { type: "example", index: 0, option: 0, value: { kind: "code", body: "x = 1" } });
  assert.equal("hint" in content.questions[0].options[0], false);
  assert.deepEqual(savePayload(content).questions[0].options[0].example, { kind: "code", body: "x = 1" });
});

test("written answers drop options when saved and offer two rows again when reopened", () => {
  const content = run(emptyContent(), { type: "answer", index: 0, answer: "text" });
  const saved = savePayload(content).questions;
  assert.deepEqual(saved[0].options, []);
  assert.equal(editorContent("", saved).questions[0].options.length, 2);
});

test("needed-by choices are the end of a day on the writer's calendar", () => {
  const now = new Date(2026, 11, 30, 15, 0).getTime();
  assert.equal(endOfDay(0, now), new Date(2026, 11, 30, 23, 59, 59, 999).getTime());
  assert.equal(endOfDay(3, now), new Date(2027, 0, 2, 23, 59, 59, 999).getTime());
  assert.equal(neededByChoice(undefined, now), "");
  assert.equal(neededByChoice(endOfDay(7, now), now), "7");
  assert.equal(neededByChoice(endOfDay(2, now), now), "other");
  const words = { late: "Late", today: "Today", tomorrow: "Tomorrow" };
  assert.deepEqual(neededByLabel(Date.now() - 1, "en", words), { text: "Late", late: true });
  assert.equal(neededByLabel(endOfDay(1, Date.now()), "en", words).text, "Tomorrow");
});

test("copied answers read like the command line's", () => {
  const [first] = answersData([
    { id: "q1", prompt: "Which?", answer: "many", required: true, options: [{ id: "o1", label: "Paper" }, { id: "o2", label: "Screen" }] },
  ], [{ questionId: "q1", choices: ["o2", "other"], other: "Both", note: "soon" }]);
  assert.deepEqual(first, { id: "q1", question: "Which?",
    choices: [{ id: "o2", label: "Screen" }, { id: "other", label: "Other" }], other: "Both", text: null, note: "soon" });
});

function fixture(replies: ((args: SaveArgs<string>) => Promise<{ id: string; revision: number; state: string }>)[] = []) {
  const calls: SaveArgs<string>[] = [];
  let running = 0, most = 0, keys = 0;
  const store = new QuestionDraftStore<string>({
    content: emptyContent(), delay: 60_000, requestKey: () => `key-${++keys}`,
    save: async args => {
      calls.push(args);
      most = Math.max(most, ++running);
      await new Promise(resolve => setTimeout(resolve, 5));
      running--;
      const reply = replies.shift();
      return reply ? reply(args) : { id: args.id ?? "ask1", revision: (args.expectedRevision ?? 0) + 1, state: "draft" };
    },
  });
  const type = (prompt: string) => store.dispatch({ type: "prompt", index: 0, prompt });
  return { store, calls, type, most: () => most };
}

test("saves run one at a time and each carries the revision before it", async () => {
  const { store, calls, type, most } = fixture();
  assert.equal(await store.flush(), true);
  assert.equal(calls.length, 0, "a blank set makes no draft");
  type("a");
  const first = store.flush();
  await new Promise(resolve => setTimeout(resolve, 1));
  type("ab");
  await Promise.all([first, store.flush(), store.flush()]);
  assert.equal(most(), 1);
  assert.deepEqual(calls.map(call => [call.questions[0].prompt, call.id, call.expectedRevision]), [["a", undefined, undefined], ["ab", "ask1", 1]]);
  assert.equal(store.getSnapshot().status, "saved");
  await store.flush();
  assert.equal(calls.length, 2, "unchanged text is not saved again");
});

test("going back to the saved text after a lost save is saved again, not taken for saved", async () => {
  // The server wrote "b" and its answer was lost, so it refuses the revision before it.
  const { store, calls, type } = fixture([undefined!, async () => { throw new Error("Connection lost"); }, async () => { throw Object.assign(new Error(), { data: { code: "ASK_CONFLICT" } }); }]);
  type("a");
  await store.flush();
  store.dispatch({ type: "title", title: "b" });
  assert.equal(await store.flush(), false);
  store.undo();
  assert.equal(await store.flush(), false);
  assert.deepEqual(calls.map(call => call.title), ["", "b", ""]);
  assert.equal(store.getSnapshot().status, "conflict");
});

test("an unknown create outcome is retried exactly, then the newer text is saved", async () => {
  const { store, calls, type } = fixture([async () => { throw new Error("Connection lost"); }]);
  type("first");
  assert.equal(await store.flush(), false);
  assert.equal(store.getSnapshot().status, "error");
  type("second");
  assert.equal(await store.flush(), true);
  assert.deepEqual(calls.map(call => [call.questions[0].prompt, call.requestId]), [["first", "key-1"], ["first", "key-1"], ["second", "key-1"]]);
  assert.equal(calls[2].id, "ask1");
});

test("a conflict stops saving, keeps the text, and can become a new draft", async () => {
  const { store, calls, type } = fixture([
    async () => ({ id: "ask1", revision: 1, state: "draft" }),
    async () => { throw new Error("ASK_CONFLICT"); },
  ]);
  type("mine");
  await store.flush();
  type("mine again");
  assert.equal(await store.flush(), false);
  assert.equal(store.getSnapshot().status, "conflict");
  type("and more");
  assert.equal(await store.flush(), false);
  assert.equal(calls.length, 2);
  assert.equal(store.getSnapshot().content.questions[0].prompt, "and more");
  assert.equal(await store.saveAsNew(), true);
  assert.deepEqual([calls[2].id, calls[2].expectedRevision, calls[2].requestId], [undefined, undefined, "key-2"]);

  store.load(editorContent("Theirs", emptyContent().questions), { id: "ask1", revision: 5 });
  assert.equal(await store.flush(), true);
  assert.equal(calls.length, 3, "a loaded version is already saved");
});

test("undo steps back through edits and redo returns them, with typing in one field as one step", async () => {
  const { store, calls, type } = fixture();
  const { undo, redo } = store;
  const prompts = () => store.getSnapshot().content.questions.map(item => item.prompt);
  const steps = () => [store.getSnapshot().canUndo, store.getSnapshot().canRedo];
  assert.deepEqual(steps(), [false, false]);
  undo();
  assert.equal(store.getSnapshot().status, "idle", "nothing to undo changes nothing");

  type("Which");
  type("Which printer?");
  store.dispatch({ type: "add" });
  store.dispatch({ type: "prompt", index: 1, prompt: "Since when?" });
  store.dispatch({ type: "delete", index: 0 });
  assert.deepEqual(prompts(), ["Since when?"]);
  undo();
  assert.deepEqual(prompts(), ["Which printer?", "Since when?"], "a deleted question returns whole");
  undo();
  undo();
  assert.deepEqual([prompts(), steps()], [["Which printer?"], [true, true]]);
  undo();
  assert.deepEqual([prompts(), steps()], [[""], [false, true]]);
  redo();
  assert.deepEqual(prompts(), ["Which printer?"]);

  // What is shown is what is saved, and new typing after an undo is its own step.
  await store.flush();
  assert.equal(calls.at(-1)!.questions[0].prompt, "Which printer?");
  type("Which scanner?");
  assert.deepEqual(steps(), [true, false], "a new edit ends redo");
  undo();
  await store.flush();
  assert.equal(calls.at(-1)!.questions[0].prompt, "Which printer?");

  store.load(editorContent("Theirs", emptyContent().questions), { id: "ask1", revision: 9 });
  assert.deepEqual(steps(), [false, false], "a loaded version starts its own history");
});

test("English and Thai staff question words have the same keys, and none are empty", () => {
  assert.deepEqual(Object.keys(staffQuestionCopy.th).sort(), Object.keys(staffQuestionCopy.en).sort());
  for (const words of Object.values(staffQuestionCopy)) {
    for (const [key, value] of Object.entries(words)) if (typeof value === "string") assert.ok(value.trim(), key);
  }
  assert.match(staffQuestionCopy.th.fileProblem({ code: "ASK_INCOMPLETE", path: "questions[1].options[0].label" }, "x"), /คำถามที่ 2 ตัวเลือก 1/);
});
