// A group where the assistant answers by itself, and the ways to talk in it. The AI and the file store
// are whatever the test makes of `fetch`; what LINE hands out is its `line.getContent` and the like.
import { createHmac } from "node:crypto";
import { vi, type Mock } from "vitest";
import { api } from "../../convex/_generated/api";
import { lineAiModels } from "../../convex/adapters/line_ai_provider";
import { sealLineAiKey } from "../../convex/domain/line_ai_settings";
import type { LineMessage } from "../../shared/line-messages";
import { HOUR, lineTalkSetup, MORNING } from "./line-talk-fixture";
import { TOKEN } from "./ticket-routing-fixture";

export async function lineIssueSetup(base: ReturnType<typeof lineTalkSetup>, line: Parameters<typeof lineTalkSetup>[0]) {
  const f = await base();
  const { t, chatId, projectId, joinedAt } = f;
  let bot = 0;
  const name = async (_to: string, sent: LineMessage[]) => ({ ids: sent.map(() => `bot-${++bot}`) });
  (line.pushMessages as Mock).mockImplementation(name);
  (line.replyMessages as Mock).mockImplementation(name);
  const keyCipher = await sealLineAiKey(projectId, "openrouter", "synthetic-openrouter-key");
  await t.run(({ db }) => db.insert("lineAiConnections", {
    projectId, provider: "openrouter", model: lineAiModels.openrouter, keyCipher, keyHint: "-key", enabled: true,
    revision: 1, authorizationRevision: 1, testedAt: MORNING - HOUR, updatedAt: MORNING - HOUR,
  }));
  await t.mutation(api.line.setAssistantEnabled, { chatId, token: TOKEN.owner, joinedAt, enabled: true, itself: true });
  await f.wait();
  await f.wait();
  vi.mocked(line.pushMessages as Mock).mockClear();

  /** One event as LINE sends it, without waiting for what follows. */
  const post = async (event: object, id: string, userId = "Usom") => {
    const body = JSON.stringify({ destination: "Ubot", events: [{
      timestamp: Date.now(), webhookEventId: id, replyToken: `token-${id}`, mode: "active", source: { type: "group", groupId: "Cgroup", userId }, ...event,
    }] });
    await t.fetch("/line/webhook/fixture", { method: "POST", body, headers: { "x-line-signature": createHmac("sha256", "synthetic-line-channel-secret").update(body).digest("base64") } });
  };
  const file = async (id: string, type = "image", userId = "Usom") => {
    await post({ type: "message", message: { id, type, contentProvider: { type: "line" } } }, `event-${id}`, userId);
    await f.wait();
  };
  const unsend = (messageId: string) => post({ type: "unsend", unsend: { messageId } }, `unsend-${messageId}`);
  let said = 0;
  const words = async (text: string, id = `words-${++said}`) => {
    await post({ type: "message", message: { id, type: "text", text: `@POS Help ${text}`, mention: { mentionees: [{ type: "user", index: 0, length: 9, userId: "Ubot", isSelf: true }] } } }, `event-${id}`);
    await f.wait();
  };
  /** Lets the bot read, act and copy: it waits a moment for a file first. */
  const read = async () => { for (const ms of [16_000, 5, 5, 5]) await f.wait(ms); };
  const tickets = () => t.run(({ db }) => db.query("tickets").collect());
  const opened = async () => (await tickets()).at(-1)!;
  const answers = () => f.replied().map(sent => sent[0]);
  const everything = () => [...f.replied(), ...f.pushed()].flatMap(sent => sent.flatMap(message => message.words));
  const events = async (ticketId: string) => (await t.run(({ db }) => db.query("ticketEvents").collect())).filter(event => event.ticketId === ticketId).map(event => event.action);
  /** Who was reminded, once for each line in their inbox. */
  const nudges = async () => (await t.run(({ db }) => db.query("staffInbox").collect())).filter(item => item.kind === "cannot_work").map(item => item.staffId);
  /** LINE's id of the bot's last message. */
  const latest = () => `bot-${bot}`;
  return { ...f, latest, post, file, unsend, words, read, tickets, opened, answers, everything, events, nudges };
}
