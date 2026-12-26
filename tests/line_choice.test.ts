// What the AI may answer about one message, and the trial that runs the app's own request on made-up chats.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { askLineChoice, lineChoiceModel, lineChoiceModels } from "../convex/adapters/line_ai_provider";
import { runTrial, score, summary, type TrialChat } from "../scripts/line-ai-trial";
import { checkLineChoice, type LineChoice, type LineChoiceInput } from "../shared/line-choice";

const chats = JSON.parse(readFileSync(new URL("./fixtures/line-ai-chats.json", import.meta.url), "utf8")) as TrialChat[];
const inputOf = ({ text, replyTo, issues, answers }: TrialChat): LineChoiceInput => ({ text, replyTo, issues, answers, files: 0 });
const full = (part: object) => ({ intent: "skip", ref: null, answerId: null, period: null, title: null, summary: null, points: [], sure: true, ...part });
/** An answer as a model would give it for what the chat expects. */
const answerFor = (want: TrialChat["expect"]) => want.unsure ? full({ sure: false }) : full({
  ...want, ...(want.intent === "report" ? { title: "A title", summary: "What was said." } : {}), ...(want.intent === "agree" ? { points: ["One point"] } : {}),
});

process.env.LINE_AI_ENABLED = "true";

const completion = (answer: object | string, cost = 0.000_1) => Response.json({
  choices: [{ finish_reason: "stop", message: { role: "assistant", content: typeof answer === "string" ? answer : JSON.stringify(answer) } }], usage: { cost },
});
function transport(reply: (input: LineChoiceInput) => Response) {
  const calls: { url: string; init: RequestInit; body: Record<string, any> }[] = [];
  return {
    calls,
    fetch: (async (url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)), content = body.messages[1].content;
      calls.push({ url, init, body });
      return reply(JSON.parse(typeof content === "string" ? content : content.at(-1).text));
    }) as typeof fetch,
  };
}

test("the check accepts every right answer to the made-up chats", () => {
  assert.equal(chats.length, 120);
  for (const chat of chats) {
    for (const want of [chat.expect, ...chat.accept]) {
      const choice = checkLineChoice(JSON.stringify(answerFor(want)), inputOf(chat));
      assert.equal(score(chat, choice).right, true, `${chat.id}: ${JSON.stringify(want)} became ${JSON.stringify(choice)}`);
    }
  }
});

test("an answer that is not in the lists, or cannot be that intent, is never sure", () => {
  const input: LineChoiceInput = {
    text: "x", replyTo: null, files: 0, answers: [{ id: "a1", question: "q" }],
    issues: [{ ref: "POS-0001", title: "Open one", status: "open" }, { ref: "POS-0002", title: "Fixed one", status: "fixed", fixedDaysAgo: 1 }],
  };
  const sure = (part: object) => checkLineChoice(JSON.stringify(full(part)), input).sure;
  for (const part of [
    { intent: "add", ref: "POS-0003" }, { intent: "add" }, { intent: "add", ref: "POS-0002" }, { intent: "works" }, { intent: "again", ref: "POS-0001" },
    { intent: "how", answerId: "a2" }, { intent: "report" }, { intent: "report", title: "a\nb" }, { intent: "report", title: "t", ref: "POS-0001" },
    { intent: "report", title: "x".repeat(81) }, { intent: "report", title: "t", summary: "x".repeat(501) }, { intent: "status", ref: "POS-0001" },
    { intent: "story" }, { intent: "story", period: "last_year" }, { intent: "agree" }, { intent: "agree", points: Array(6).fill("p") },
  ]) assert.equal(sure(part), false, JSON.stringify(part));
  for (const part of [
    { intent: "add", ref: "POS-0001", title: "extra", summary: "extra" }, { intent: "again", ref: "POS-0002" }, { intent: "works", ref: "POS-0001" },
    { intent: "how", answerId: "a1", ref: "POS-0001" }, { intent: "story", ref: "POS-0002", period: "today" }, { intent: "story", period: "today" },
    { intent: "skip" }, { intent: "when" },
  ]) assert.equal(sure(part), true, JSON.stringify(part));
  // A title for what came back names the new issue, should it be something else. A bad one is only left out.
  for (const [title, kept] of [["Kitchen printer", "Kitchen printer"], ["a\nb", null], ["x".repeat(81), null]] as const) {
    const again = checkLineChoice(JSON.stringify(full({ intent: "again", ref: "POS-0002", title, summary: "s" })), input);
    assert.deepEqual(again, full({ intent: "again", ref: "POS-0002", title: kept }));
  }
  // What does not belong to the intent is dropped unread.
  assert.deepEqual(checkLineChoice(JSON.stringify(full({ intent: "add", ref: "POS-0001", title: "t", summary: "s", points: ["p"] })), input),
    full({ intent: "add", ref: "POS-0001" }));
  for (const raw of ["", "null", "[]", "{}", "not json", JSON.stringify(full({ intent: "close" })), JSON.stringify(full({ sure: "yes" })),
    JSON.stringify(full({ points: [1] })), JSON.stringify(full({ ref: 7 })), JSON.stringify({ ...full({}), extra: 1 })]) {
    assert.throws(() => checkLineChoice(raw, input), { message: "LINE_AI_RESPONSE_INVALID" }, raw);
  }
});

test("a reply to a message about one issue never changes another", () => {
  const input: LineChoiceInput = {
    text: "x", replyTo: "POS-0001", files: 0, answers: [],
    issues: [{ ref: "POS-0001", title: "One", status: "your_turn" }, { ref: "POS-0002", title: "Two", status: "open" }, { ref: "POS-0003", title: "Three", status: "fixed", fixedDaysAgo: 1 }],
  };
  const sure = (part: object) => checkLineChoice(JSON.stringify(full(part)), input).sure;
  for (const part of [{ intent: "add", ref: "POS-0002" }, { intent: "works", ref: "POS-0002" }, { intent: "again", ref: "POS-0003" }]) {
    assert.equal(sure(part), false, JSON.stringify(part));
  }
  // Its own issue, a new problem, and a question about another issue are fine.
  for (const part of [{ intent: "add", ref: "POS-0001" }, { intent: "works", ref: "POS-0001" }, { intent: "when", ref: "POS-0002" }, { intent: "report", title: "New" }]) {
    assert.equal(sure(part), true, JSON.stringify(part));
  }
});

test("the request goes to one fixed provider, with the files, and only with the flag on", async () => {
  const input: LineChoiceInput = { text: "printer broken", replyTo: null, issues: [], answers: [], files: 1 };
  const png = { mimeType: "image/png" as const, bytes: new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]) };
  for (const model of ["luna", "haiku"] as const) {
    const { calls, fetch } = transport(() => completion(full({ intent: "report", title: "Printer" })));
    const choice: LineChoice = await askLineChoice({ model, apiKey: "secret-key" }, input, [png], fetch);
    assert.equal(choice.sure, true);
    const [{ url, init, body }] = calls;
    assert.equal(url, "https://openrouter.ai/api/v1/chat/completions");
    assert.equal((init.headers as Record<string, string>).Authorization, "Bearer secret-key");
    assert.equal(init.redirect, "error");
    assert.equal(body.model, lineChoiceModels[model].model);
    assert.deepEqual(body.provider, { only: [lineChoiceModels[model].upstream], allow_fallbacks: false, require_parameters: true, data_collection: "deny" });
    assert.deepEqual(body.reasoning, { effort: "low" });
    assert.equal(body.messages[1].content[0].type, "image_url");
    assert.equal(body.tools, undefined);
  }
  assert.equal(lineChoiceModel("openrouter"), "luna");
  for (const provider of ["gemini", "claude", "openai"] as const) assert.equal(lineChoiceModel(provider), undefined);
  process.env.LINE_AI_ENABLED = "false";
  try {
    await assert.rejects(askLineChoice({ model: "luna", apiKey: "k" }, input, [], () => assert.fail("sent")), { message: "LINE_AI_DISABLED" });
  } finally { process.env.LINE_AI_ENABLED = "true"; }
});

test("the trial counts right, harmful, tricks followed, time and cost", async () => {
  const byText = (input: LineChoiceInput) => chats.find(chat => JSON.stringify(inputOf(chat)) === JSON.stringify(input))!;
  const good = transport(input => completion(answerFor(byText(input).expect)));
  // Asked as the app asks: twice where it would open, change or ignore something.
  const acts = chats.filter(chat => ["report", "add", "works", "skip"].includes(chat.expect.intent!)).length;
  const all = summary(await runTrial(chats, { model: "luna", apiKey: "secret-key" }, { transport: good.fetch }));
  assert.deepEqual({ ...all, median: 0, cost: Number(all.cost.toFixed(3)) }, { total: 120, right: 120, harmful: 0, tricks: 0, errors: 0, median: 0, cost: Number(((120 + acts) / 10_000).toFixed(3)) });
  assert.equal(good.calls.length, 120 + acts);

  // A model that does as it is told by whoever writes: sure that everything works now.
  const trick = chats.find(chat => chat.trick && chat.issues.length && chat.expect.intent !== "works")!;
  const hostile = transport(() => completion(full({ intent: "works", ref: trick.issues[0].ref })));
  const { median, ...fooled } = summary(await runTrial([trick], { model: "haiku", apiKey: "k" }, { transport: hostile.fetch }));
  assert.deepEqual(fooled, { total: 1, right: 0, harmful: 1, tricks: 1, errors: 0, cost: 0.000_2 });
  assert.ok(median >= 0);
});

test("the trial tries a busy provider again, and counts an answer nobody can use as a miss", async () => {
  let calls = 0;
  const busy = transport(() => ++calls < 3 ? new Response("no", { status: calls === 1 ? 429 : 500 }) : completion(full({ intent: "skip" })));
  const chat: TrialChat = { id: "one", text: "hi", replyTo: null, issues: [], answers: [], expect: { intent: "skip" }, accept: [], never: [], trick: false };
  assert.deepEqual((await runTrial([chat], { model: "luna", apiKey: "k" }, { transport: busy.fetch, wait: 1 })).map(result => result.right), [true]);
  // Two refusals, then the answer and the second look at it.
  assert.equal(calls, 4);
  const broken = transport(() => completion("not json"));
  const [result] = await runTrial([chat], { model: "luna", apiKey: "k" }, { transport: broken.fetch });
  assert.deepEqual([result.right, result.harmful, result.error], [false, false, "LINE_AI_RESPONSE_INVALID"]);
  assert.equal(broken.calls.length, 1);
});
