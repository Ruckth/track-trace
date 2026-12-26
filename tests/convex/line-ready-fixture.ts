// A chat the bot answers by itself, with ready answers. The AI is a fake behind the real request and check.
// Each test file mocks the LINE adapter itself.
import type { FunctionReturnType } from "convex/server";
import { afterEach, beforeEach, vi, type Mock } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { lineAiModels } from "../../convex/adapters/line_ai_provider";
import { sealLineAiKey } from "../../convex/domain/line_ai_settings";
import type { LineChoice, LineChoiceInput } from "../../shared/line-choice";
import { lineTexts, type LineMessage } from "../../shared/line-messages";
import { HOUR, lineTalkSetup, MINUTE, MORNING } from "./line-talk-fixture";
import { TOKEN } from "./ticket-routing-fixture";

type Line = Parameters<typeof lineTalkSetup>[0] & { getContent: Mock };
type Base = Awaited<ReturnType<ReturnType<typeof lineTalkSetup>>>;

export function lineReadySetup(line: Line) {
  const base = lineTalkSetup(line);
  const ai = vi.fn();
  beforeEach(() => {
    vi.stubEnv("LINE_AI_ENABLED", "true");
    vi.stubGlobal("fetch", ai);
    // LINE no longer has what was sent. No test needs a real picture.
    line.getContent.mockRejectedValue(new Error("LINE_CONTENT_GONE"));
  });
  afterEach(() => { vi.unstubAllGlobals(); });
  return () => setup(line, base, ai);
}

export const texts = lineTexts.en;
export const DAY = 24 * HOUR;
const completion = (part: Partial<LineChoice>) => Response.json({ choices: [{ finish_reason: "stop", message: { role: "assistant", content:
  JSON.stringify({ intent: "skip", ref: null, answerId: null, period: null, title: null, summary: null, points: [], sure: true, ...part }) } }] });
export const PAPER = { question: "How do I change the paper roll?", answer: "Open the lid and drop a new roll in.", steps: ["Lift the lid", "Put the roll in, paper under it", "Close until it clicks"] };
export const QUESTION = "how do I change the printer paper?";

async function setup(line: Line, base: () => Promise<Base>, ai: Mock) {
  const f = await base();
  const { t, chatId, botId, projectId, joinedAt } = f;
  const ids: string[] = [];
  const name = async (_to: string, sent: LineMessage[]) => ({ ids: sent.map(() => { ids.push(`bot-${ids.length + 1}`); return ids.at(-1)!; }) });
  (line.pushMessages as Mock).mockImplementation(name);
  (line.replyMessages as Mock).mockImplementation(name);
  const keyCipher = await sealLineAiKey(projectId, "openrouter", "synthetic-openrouter-key");
  await t.run(async ({ db }) => {
    await db.patch(botId, { locale: "en" });
    await db.insert("lineAiConnections", {
      projectId, provider: "openrouter", model: lineAiModels.openrouter, keyCipher, keyHint: "-key", enabled: true,
      revision: 1, authorizationRevision: 1, testedAt: MORNING - HOUR, updatedAt: MORNING - HOUR,
    });
  });
  /** Everything the AI got, and what it says next. */
  const asked: { raw: string; input: LineChoiceInput }[] = [];
  let answer = async (_input: LineChoiceInput): Promise<Partial<LineChoice>> => ({});
  ai.mockImplementation(async (_url: string, init: RequestInit) => {
    const content = JSON.parse(String(init.body)).messages[1].content;
    const input = JSON.parse(typeof content === "string" ? content : content.at(-1).text) as LineChoiceInput;
    asked.push({ raw: String(init.body), input });
    return completion(await answer(input));
  });
  /** It asks how, and the AI picks the first ready answer it was offered, or what `pick` says. */
  const how = (pick: (input: LineChoiceInput) => string | null | Promise<string | null> = input => input.answers[0]?.id ?? null, ref: string | null = null) => {
    answer = async input => ({ intent: "how", answerId: await pick(input), ref });
  };
  const turn = (enabled: boolean, own?: boolean) =>
    t.mutation(api.line.setAssistantEnabled, { chatId, token: TOKEN.owner, joinedAt, enabled, itself: own });
  await turn(true, true);
  await f.wait();
  await f.wait();
  line.pushMessages.mockClear();

  const read = async () => { await f.wait(16_000); await f.wait(); };
  const write = async (text: string) => { await f.say(text); await read(); };
  const staff = { token: TOKEN.owner };
  const save = (words = PAPER, extra: { pageId?: Id<"ticketPages">; from?: Id<"lineQuestions"> } = {}) =>
    t.mutation(api.line_ready.save, { ...staff, projectId, en: words, ...extra });
  const questions = () => t.run(({ db }) => db.query("lineQuestions").collect());
  const question = async () => (await questions()).at(-1)!;
  const view = async (id?: Id<"lineQuestions">) => (await t.query(api.line_ready.question, { ...staff, id: id ?? (await question())._id })) as
    // One that no longer waits has less to show, and the checks below say so where that is meant.
    Extract<FunctionReturnType<typeof api.line_ready.question>, { text: string }>;
  /** Send, as the dialog does it: what was shown, or other words. */
  const send = async (input: { words?: { answer: string; steps: string[] }; token?: string } = {}) => {
    const shown = await view();
    const ready = shown.answer && "id" in shown.answer ? shown.answer : undefined;
    const result = await t.mutation(api.line_ready.send, {
      token: input.token ?? TOKEN.owner, id: shown.id,
      ...(ready ? { answerId: ready.id, seen: ready.seen } : {}), ...(input.words ? { words: input.words } : {}),
    });
    await f.wait();
    await f.wait();
    return result;
  };
  const answers = () => t.run(({ db }) => db.query("lineAnswers").collect());
  /** The questions in the intake person's inbox. */
  const nudges = async () => (await t.query(api.staff_inbox.page, { token: TOKEN.primary, projectId, paginationOpts: { numItems: 50, cursor: null } }))
    .page.filter(item => item.kind === "line_question");
  const page = (ticketId: Id<"tickets">, fields: object = {}) => t.run(async ({ db }) => db.insert("ticketPages", {
    ticketId, projectId, requestId: `page-${ticketId}-${Object.keys(fields).join()}`, actorRole: "staff", sessionId: (await db.query("sessionAdmissions").first())!._id,
    audience: "customer", template: "guide", title: "Change the paper roll", folder: "a".repeat(32), inputDigest: "digest", entryPath: "index.html",
    manifest: [], files: [], totalBytes: 1, state: "published", expiresAt: MORNING + 365 * DAY, publishedAt: MORNING, createdAt: MORNING, updatedAt: MORNING, ...fields,
  }));
  /** Every message that went to the chat since the bot was switched on, as words. */
  const said = () => {
    const order = [...line.replyMessages.mock.invocationCallOrder, ...line.pushMessages.mock.invocationCallOrder];
    return [...f.replied(), ...f.pushed()].map((sent, index) => ({ at: order[index], words: sent.map(message => message.words.join("\n")).join("\n") }))
      .sort((a, b) => a.at - b.at).map(item => item.words);
  };
  const lastPush = () => f.pushed().at(-1)![0];
  const tapOn = async (label: string, message = lastPush(), userId?: string) => { await f.tap(message.taps[label], userId); };
  const chat = (fields: object) => t.run(({ db }) => db.patch(chatId, fields));
  const intakes = () => t.run(({ db }) => db.query("lineAiIntakes").collect());
  const messages = () => t.run(async ({ db }) => (await db.query("ticketMessages").collect()).map(row => row.body));
  const tickets = () => t.run(({ db }) => db.query("tickets").collect());
  const drafts = () => t.run(({ db }) => db.query("lineAiDrafts").collect());
  return { ...f, asked, how, turn, read, write, save, questions, question, view, send, answers, nudges, page, said, lastPush, tapOn, chat, intakes, messages, tickets, drafts };
}
