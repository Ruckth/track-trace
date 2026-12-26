// One LINE group of a Project, and what it takes to talk with its bot. Each test file mocks the LINE adapter itself.
import { createHmac } from "node:crypto";
import { beforeEach, expect, vi, type Mock } from "vitest";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";
import { sealLineSecret } from "../../convex/line_crypto";
import type { LineMessage } from "../../shared/line-messages";
import { routingFixture, setupRoutingTestClock, TOKEN } from "./ticket-routing-fixture";

/** Ten in the morning in Bangkok. */
export const MORNING = Date.UTC(2026, 10, 20, 3);
export const MINUTE = 60_000, HOUR = 60 * MINUTE;
const secret = "synthetic-line-channel-secret";
type Line = Record<"pushMessages" | "replyMessages" | "member" | "quota", Mock>;

export function lineTalkSetup(line: Line) {
  setupRoutingTestClock();
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("LINE_SECRETS_KEY", Buffer.alloc(32, 1).toString("base64"));
    vi.stubEnv("LINE_TALK_ENABLED", "true");
    vi.stubEnv("TICKET_APP_ORIGINS", "https://app.example");
    vi.stubEnv("CONVEX_SITE_URL", "https://site.example");
    line.pushMessages.mockResolvedValue("accepted");
    line.replyMessages.mockResolvedValue("accepted");
    line.member.mockResolvedValue({ displayName: "Som" });
    line.quota.mockResolvedValue({ limit: 300, used: 12 });
  });
  return () => setup(line);
}

/** The words of a message and the taps it offers, in the order they stand. */
function read(message: LineMessage) {
  const words: string[] = [], taps: Record<string, string> = {}, links: string[] = [];
  const walk = (part: unknown) => {
    if (!part || typeof part !== "object") return;
    const { text, action, contents } = part as { text?: string; action?: { type: string; label: string; data: string; uri: string }; contents?: unknown[] };
    if (text) words.push(text);
    if (action?.type === "postback") taps[action.label] = action.data;
    if (action?.type === "uri") links.push(action.uri);
    contents?.forEach(walk);
  };
  if (message.type === "text") words.push(message.text);
  else walk(message.contents.body);
  return { words, taps, links };
}

async function setup(line: Line) {
  const f = await routingFixture(), { t, projectId, customerId } = f;
  const [secretCipher, tokenCipher] = await Promise.all([sealLineSecret(secret), sealLineSecret("synthetic-line-access-token")]);
  const joinedAt = MORNING - HOUR;
  const { botId, chatId } = await t.run(async ({ db }) => {
    const botId = await db.insert("lineBots", {
      projectId, name: "POS Help", lineUserId: "Ubot", basicId: "@pos", displayName: "POS Help", locale: "en", state: "active", webhookSlug: "fixture",
      signatureFailures: 0, secretCipher, tokenCipher, secretHint: "cret", tokenHint: "oken", allowDirectChats: false, createdAt: joinedAt, updatedAt: joinedAt,
    });
    const chat = { projectId, botId, kind: "group" as const, state: "active" as const, notify: "own" as const, allowCreate: true, joinedAt, lastEventAt: joinedAt };
    const chatId = await db.insert("lineChats", { ...chat, lineChatId: "Cgroup", name: "Shop group", ownerCustomerId: customerId });
    await db.insert("lineChats", { ...chat, lineChatId: "Cother", name: "Other shop" });
    return { botId, chatId };
  });
  let sequence = 0;
  const ticket = async (id: Id<"tickets">) => (await t.run(({ db }) => db.get(id)))!;
  /** A Ticket that came from the group. */
  const create = async (title: string, token = TOKEN.customer, classification?: { restricted: boolean }) => {
    const ticketId = await f.create(title, token, classification);
    await t.run(async ({ db }) => {
      const { ticketNumber } = (await db.get(ticketId))!;
      await db.insert("lineAiTicketLinks", { projectId, chatId, joinedAt, ticketId, ticketNumber, told: "sent" });
    });
    return ticketId;
  };
  const wait = async (ms = 5) => {
    await vi.advanceTimersByTimeAsync(ms);
    await t.finishInProgressScheduledFunctions();
  };
  const status = async (id: Id<"tickets">, next: Doc<"tickets">["status"]) =>
    await t.mutation(api.tickets.updateTicketStatus, { token: TOKEN.owner, id, status: next, expectedVersion: (await ticket(id)).version });
  const reply = (id: Id<"tickets">, body: string, extra: object = {}) =>
    t.mutation(api.conversations.send, { token: TOKEN.owner, id, body, requestReply: false, requestId: `reply-${++sequence}`, ...extra });
  const yesNo = async (ticketId: Id<"tickets">, prompt: string) =>
    (await t.mutation(api.asks.sendYesNo, { token: TOKEN.owner, ticketId, prompt, requestId: `ask-${++sequence}` })).id;
  const receive = async (event: object, id = `event-${++sequence}`, lineChatId = "Cgroup") => {
    const body = JSON.stringify({ destination: "Ubot", events: [{
      timestamp: Date.now(), webhookEventId: id, replyToken: `token-${id}`, mode: "active", source: { type: "group", groupId: lineChatId, userId: "Usom" }, ...event,
    }] });
    const response = await t.fetch("/line/webhook/fixture", { method: "POST", body, headers: { "x-line-signature": createHmac("sha256", secret).update(body).digest("base64") } });
    expect(response.status).toBe(200);
    await wait();
    await wait();
  };
  const tap = (data: string, userId = "Usom", lineChatId = "Cgroup", id?: string) =>
    receive({ type: "postback", postback: { data }, source: { type: "group", groupId: lineChatId, userId } }, id, lineChatId);
  const say = (text: string, tag = "@POS Help") => receive({ type: "message", message: {
    id: `message-${++sequence}`, type: "text", text: `${tag} ${text}`.trim(),
    mention: { mentionees: [{ type: "user", index: 0, length: tag.length, userId: "Ubot", isSelf: true }] },
  } });
  const sent = (mock: Mock) => mock.mock.calls.map(([, messages]) => (messages as LineMessage[]).map(read));
  const pushed = () => sent(line.pushMessages), replied = () => sent(line.replyMessages);
  vi.setSystemTime(MORNING);
  return { ...f, botId, chatId, joinedAt, ticket, create, wait, status, reply, yesNo, receive, tap, say, pushed, replied };
}
