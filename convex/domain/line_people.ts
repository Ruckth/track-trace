/**
 * People in a LINE chat act for the chat's Ticket owner. Each has a session row of
 * their own, so history can tell them apart, as it does for a Ticket key.
 */
import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { readOnce } from "./read_once";

const PREFIX = "line:";

type Chat = Pick<Doc<"lineChats">, "_id" | "joinedAt" | "botId">;

const personIn = (ctx: Pick<QueryCtx, "db">, chat: Chat, digest: string) =>
  ctx.db.query("linePeople").withIndex("by_chat_person", q => q.eq("chatId", chat._id).eq("joinedAt", chat.joinedAt).eq("digest", digest)).unique();

/**
 * Somebody wrote to the bot, or with `tapped`, pressed a button. `botDigest` names them in every chat of
 * the bot. A tap records nobody by itself: it only fills in a row that its own work made.
 */
export async function seePerson(ctx: MutationCtx, chat: Chat, digest: string | undefined, botDigest: string | undefined, tapped = false) {
  if (!digest || !botDigest) return undefined;
  const now = Date.now(), person = await personIn(ctx, chat, digest);
  if (!person) return tapped ? undefined : await ctx.db.insert("linePeople", { chatId: chat._id, joinedAt: chat.joinedAt, digest, botDigest, wroteAt: now, updatedAt: now });
  await ctx.db.patch(person._id, { botDigest, wroteAt: now });
  return person._id;
}

export const teamMark = (ctx: Pick<QueryCtx, "db">, botId: Id<"lineBots">, botDigest: string) =>
  ctx.db.query("lineTeam").withIndex("by_bot_person", q => q.eq("botId", botId).eq("digest", botDigest)).unique();

export async function isTeam(ctx: Pick<QueryCtx, "db">, botId: Id<"lineBots">, botDigest: string | undefined) {
  return !!botDigest && (await teamMark(ctx, botId, botDigest))?.team === true;
}

/** Whether whoever wrote or tapped is our own team, as it stands now. */
export async function teamSender(ctx: Pick<QueryCtx, "db">, chat: Chat, digest: string | undefined) {
  return !!digest && await isTeam(ctx, chat.botId, (await personIn(ctx, chat, digest))?.botDigest);
}

/** Written once per person, chat and owner. It is not a Convex Auth session, so nobody can sign in with it. */
export async function lineSession(ctx: MutationCtx, chat: Doc<"lineChats">, owner: Doc<"customers">, digest: string) {
  const now = Date.now(), { _id: customerId, userId, generation } = owner;
  let person = await personIn(ctx, chat, digest);
  const current = person?.sessionId && await ctx.db.get(person.sessionId);
  if (person && current && current.customerId === customerId && current.generation === generation) return { person, session: current };
  if (!person) person = (await ctx.db.get(await ctx.db.insert("linePeople", { chatId: chat._id, joinedAt: chat.joinedAt, digest, updatedAt: now })))!;
  const sessionId = await ctx.db.insert("sessionAdmissions", {
    authSessionId: `${PREFIX}${person._id}`, method: "line", principal: "customer", userId, customerId, generation, createdAt: now,
  });
  await ctx.db.patch(person._id, { sessionId });
  return { person, session: (await ctx.db.get(sessionId))! };
}

/**
 * What a person did is saved already; their LINE name follows a moment later. `from` is the row that holds
 * their LINE id, sealed. True when the name was asked for, so the row keeps the id until then.
 */
export async function askName(ctx: MutationCtx, from: Id<"lineTalkEvents"> | Id<"lineAiIntakes">, personId: Id<"linePeople"> | undefined, senderCipher: string | undefined) {
  const person = personId && await ctx.db.get(personId);
  if (!person || !senderCipher || (person.name !== undefined && person.updatedAt >= Date.now() - 24 * 60 * 60_000)) return false;
  await ctx.scheduler.runAfter(0, internal.line_talk.learnName, { eventId: from, personId: person._id });
  return true;
}

/**
 * Who in LINE is behind an audit row, for staff: undefined for anybody who did it in the app. `lineName` is
 * "" while it is unknown. `linePerson` is there when they can be marked as our team and are not.
 */
export function lineWriterReader(ctx: Pick<QueryCtx, "db">) {
  const personOf = readOnce(async (id: Id<"linePeople">): Promise<LineWriter> => {
    const person = await ctx.db.get(id);
    if (!person) return { lineName: "" };
    const chat = person.botDigest ? await ctx.db.get(person.chatId) : null;
    const mark = chat ? await isTeam(ctx, chat.botId, person.botDigest) ? { lineTeam: true as const } : { linePerson: person._id } : {};
    return { lineName: person.name ?? "", ...mark };
  });
  const sessionOf = readOnce(async (sessionId: Doc<"ticketEvents">["sessionId"]) => {
    const id = ctx.db.normalizeId("sessionAdmissions", sessionId), session = id && await ctx.db.get(id);
    if (session?.method !== "line") return undefined;
    const person = ctx.db.normalizeId("linePeople", session.authSessionId.slice(PREFIX.length));
    return person ? await personOf(person) : { lineName: "" };
  });
  return Object.assign(sessionOf, { person: personOf });
}
export type LineWriter = { lineName: string; lineTeam?: true; linePerson?: Id<"linePeople"> };
