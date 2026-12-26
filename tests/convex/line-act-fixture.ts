// A chat the bot answers by itself. The AI is a fake behind the real request and check, so every answer
// goes through the same code as a real one. Each test file mocks the LINE adapter itself.
import { afterEach, beforeEach, expect, vi, type Mock } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { lineAiModels } from "../../convex/adapters/line_ai_provider";
import { sealLineAiKey } from "../../convex/domain/line_ai_settings";
import type { LineChoice, LineChoiceInput } from "../../shared/line-choice";
import { lineTexts, type LineLocale, type LineMessage } from "../../shared/line-messages";
import { HOUR, lineTalkSetup, MINUTE, MORNING } from "./line-talk-fixture";
import { TOKEN } from "./ticket-routing-fixture";

type Line = Parameters<typeof lineTalkSetup>[0];
type Base = Awaited<ReturnType<ReturnType<typeof lineTalkSetup>>>;
type Says = Partial<LineChoice> | ((input: LineChoiceInput) => Partial<LineChoice>);

export function lineActSetup(line: Line) {
  const base = lineTalkSetup(line);
  const ai = vi.fn();
  beforeEach(() => {
    vi.stubEnv("LINE_AI_ENABLED", "true");
    vi.stubGlobal("fetch", ai);
  });
  afterEach(() => { vi.unstubAllGlobals(); });
  return (options: { itself?: boolean; locale?: LineLocale } = {}) => setup(line, base, ai, options);
}

export const completion = (content: string, extra: object = {}) =>
  Response.json({ choices: [{ finish_reason: "stop", message: { role: "assistant", content }, ...extra }] });
export const choice = (part: Partial<LineChoice>) =>
  JSON.stringify({ intent: "skip", ref: null, answerId: null, period: null, title: null, summary: null, points: [], sure: true, ...part });

async function setup(line: Line, base: () => Promise<Base>, ai: Mock, { itself = true, locale = "en" as LineLocale }) {
  const f = await base();
  const { t, chatId, botId, projectId, joinedAt } = f;
  const ids: string[] = [];
  const name = async (_to: string, sent: LineMessage[]) => ({ ids: sent.map(() => { ids.push(`bot-${ids.length + 1}`); return ids.at(-1)!; }) });
  (line.pushMessages as Mock).mockImplementation(name);
  (line.replyMessages as Mock).mockImplementation(name);
  const keyCipher = await sealLineAiKey(projectId, "openrouter", "synthetic-openrouter-key");
  await t.run(async ({ db }) => {
    await db.patch(botId, { locale });
    await db.insert("lineAiConnections", {
      projectId, provider: "openrouter", model: lineAiModels.openrouter, keyCipher, keyHint: "-key", enabled: true,
      revision: 1, authorizationRevision: 1, testedAt: MORNING - HOUR, updatedAt: MORNING - HOUR,
    });
  });

  /** Every request the AI got. */
  const asked: { body: Record<string, any>; input: LineChoiceInput }[] = [];
  let answer: (input: LineChoiceInput) => Response | Promise<Response> = () => completion(choice({}));
  ai.mockImplementation(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body)), content = body.messages[1].content;
    const input = JSON.parse(typeof content === "string" ? content : content.at(-1).text) as LineChoiceInput;
    asked.push({ body, input });
    return await answer(input);
  });
  const says = (part: Says) => { answer = input => completion(choice(typeof part === "function" ? part(input) : part)); };
  /** The AI says this, and something changes while it reads: on the second look, or on the only one. */
  const during = (part: Partial<LineChoice>, change: () => unknown) => {
    let calls = 0;
    answer = async () => {
      if (++calls === (part.sure === false ? 1 : 2)) await change();
      return completion(choice(part));
    };
  };

  const turn = (enabled: boolean, own?: boolean) =>
    t.mutation(api.line.setAssistantEnabled, { chatId, token: TOKEN.owner, joinedAt, enabled, itself: own });
  await turn(true, itself);
  await f.wait();
  await f.wait();
  line.pushMessages.mockClear();

  /** Lets the bot read and act: it waits a moment for a file first. */
  const read = async () => { await f.wait(16_000); await f.wait(); };
  /** Somebody writes to the bot, and it has had time to act. */
  const write = async (text: string) => { await f.say(text); await read(); };
  let replies = 0;
  /** Somebody replies to one of the bot's messages. */
  const quote = async (quotedMessageId: string, text: string) => {
    await f.receive({ type: "message", message: { id: `reply-said-${++replies}`, type: "text", quotedMessageId, text } });
    await read();
  };
  /** The words of each answer the bot gave with a free reply, oldest first. */
  const answers = () => f.replied().map(sent => sent[0].words.join("\n"));
  const all = () => t.run(async ({ db }) => ({
    tickets: await db.query("tickets").collect(),
    messages: (await db.query("ticketMessages").collect()).map(row => row.body),
    drafts: await db.query("lineAiDrafts").collect(),
    intakes: await db.query("lineAiIntakes").collect(),
  }));
  /** One message of the bot about this issue alone, as its number. */
  const news = async (ticketId: Id<"tickets">) => {
    await f.reply(ticketId, "We are looking at it.");
    await f.wait(MINUTE);
    await f.wait();
    return ids.at(-1)!;
  };
  const close = async (id: Id<"tickets">) => await t.mutation(api.tickets.updateTicketStatus, {
    token: TOKEN.owner, id, status: "done", expectedVersion: (await f.ticket(id)).version,
  });
  const restrict = (id: Id<"tickets">) => t.run(({ db }) => db.patch(id, { routingClassification: { restricted: true, reviewed: true } }));
  const chat = async () => (await t.run(({ db }) => db.get(chatId)))!;
  const patch = (id: Id<"tickets">, fields: object) => t.run(({ db }) => db.patch(id, fields));
  /** The inbox line about LINE suggestions, as the intake person sees it. */
  const inbox = async () => (await t.query(api.staff_inbox.page, { token: TOKEN.primary, projectId, paginationOpts: { numItems: 50, cursor: null } }))
    .page.filter(item => item.kind === "line_waiting");
  const review = async () => (await t.query(api.line_ai_reviews.list, { token: TOKEN.owner, projectId, paginationOpts: { numItems: 50, cursor: null } })).page;
  return { ...f, locale, ai, ids, asked, says, during, fails: (next: typeof answer) => { answer = next; }, turn, read, write, quote, answers, all, news, close, restrict, chat, patch, inbox, review };
}
export type Fixture = Awaited<ReturnType<typeof setup>>;

/** Nothing was done, the words wait for staff, and the group was told they were passed on. */
export async function passedOn(f: Fixture, words: string, warning?: string) {
  const { drafts, intakes } = await f.all();
  expect(intakes.at(-1)).toMatchObject({ state: "draft", text: words });
  expect(intakes.at(-1)!.outcome).toMatchObject({ did: "passed" });
  expect(drafts.at(-1)).toMatchObject({ state: "review", intakeId: intakes.at(-1)!._id });
  expect(drafts.at(-1)!.warning).toBe(warning);
  expect(f.answers().at(-1)).toBe(lineTexts[f.locale].passed);
}
