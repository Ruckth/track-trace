/**
 * People in a LINE chat act for the chat's Ticket owner. Each has a session row of
 * their own, so history can tell them apart, as it does for a Ticket key.
 */
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { readOnce } from "./read_once";

const PREFIX = "line:";

/** Written once per person, chat and owner. It is not a Convex Auth session, so nobody can sign in with it. */
export async function lineSession(ctx: MutationCtx, chat: Doc<"lineChats">, owner: Doc<"customers">, digest: string) {
  const now = Date.now(), { _id: customerId, userId, generation } = owner;
  let person = await ctx.db.query("linePeople").withIndex("by_chat_person", q => q.eq("chatId", chat._id).eq("joinedAt", chat.joinedAt).eq("digest", digest)).unique();
  const current = person?.sessionId && await ctx.db.get(person.sessionId);
  if (person && current && current.customerId === customerId && current.generation === generation) return { person, session: current };
  if (!person) person = (await ctx.db.get(await ctx.db.insert("linePeople", { chatId: chat._id, joinedAt: chat.joinedAt, digest, updatedAt: now })))!;
  const sessionId = await ctx.db.insert("sessionAdmissions", {
    authSessionId: `${PREFIX}${person._id}`, method: "line", principal: "customer", userId, customerId, generation, createdAt: now,
  });
  await ctx.db.patch(person._id, { sessionId });
  return { person, session: (await ctx.db.get(sessionId))! };
}

/** Reads the LINE name behind an audit row: "" while it is unknown, and undefined for anybody who did it in the app. */
export function lineNameReader(ctx: Pick<QueryCtx, "db">) {
  return readOnce(async (sessionId: Doc<"ticketEvents">["sessionId"]) => {
    const id = ctx.db.normalizeId("sessionAdmissions", sessionId), session = id && await ctx.db.get(id);
    if (session?.method !== "line") return undefined;
    const person = ctx.db.normalizeId("linePeople", session.authSessionId.slice(PREFIX.length));
    return (person && await ctx.db.get(person))?.name ?? "";
  });
}
