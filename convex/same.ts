/** One problem, many customers: staff only. Rules live in domain/same.ts. */
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { errorCode } from "../shared/errors";
import { assertStaffActor } from "./authz";
import * as same from "./domain/same";
import { dropEmptyShared, membersOf } from "./domain/same_count";
import { retentionHeld } from "../shared/pilot-settings";
import { SAME_EMPTY_MS } from "../shared/same";
import { internalJobMutation, staffMutation, staffQuery } from "./functions";
import { actorOfAdmission } from "./session_auth";

export const get = staffQuery({ name: "same:get", ...same.get });
export const suggest = staffQuery({ name: "same:suggest", ...same.suggest });
export const hint = staffQuery({ name: "same:hint", ...same.hint });
export const join = staffMutation({ name: "same:join", ...same.join });
export const leave = staffMutation({ name: "same:leave", ...same.leave });
export const rename = staffMutation({ name: "same:rename", ...same.rename });
export const send = staffMutation({ name: "same:send", ...same.send });
export const undo = staffMutation({ name: "same:undo", ...same.undo });
export const retry = staffMutation({ name: "same:retry", ...same.retry });

/** The time for Undo is over. */
export const launch = internalJobMutation({
  name: "same:launch", args: { sendId: v.id("sharedSends") },
  handler: async (ctx, { sendId }) => {
    const current = await ctx.db.get(sendId);
    if (current?.state !== "waiting") return;
    await ctx.db.patch(sendId, { state: "going" });
    await ctx.scheduler.runAfter(0, internal.same.deliver, { sendId });
  },
});

const one = { sendId: v.id("sharedSends"), ticketId: v.id("tickets") };

/**
 * One Ticket, as the person who pressed, with their session checked again. A transaction of its own, so
 * one that is refused leaves nothing behind.
 */
export const apply = internalJobMutation({
  name: "same:apply", args: one,
  handler: async (ctx, { sendId, ticketId }) => {
    const current = await ctx.db.get(sendId);
    const item = current?.items.find(row => row.ticketId === ticketId);
    if (current?.state !== "going" || item?.state !== "waiting") return;
    const session = await ctx.db.get(item.sessionId ?? current.sessionId);
    if (!session) throw new Error("SESSION_EXPIRED");
    const actor = await actorOfAdmission(ctx, session);
    assertStaffActor(actor);
    await same.applyItem(Object.assign(ctx, { actor, session }), current, item);
  },
});

/** The next Ticket that still waits, then the one after it, so that LINE takes what one chat gets as one message. */
export const deliver = internalJobMutation({
  name: "same:deliver", args: { sendId: v.id("sharedSends") },
  handler: async (ctx, { sendId }) => {
    const current = await ctx.db.get(sendId);
    const item = current?.state === "going" ? current.items.find(row => row.state === "waiting") : undefined;
    if (!current || !item) return;
    let why: string | undefined;
    try { await ctx.runMutation(internal.same.apply, { sendId, ticketId: item.ticketId }); }
    catch (error) { why = errorCode(error) ?? "INTERNAL_ERROR"; }
    await ctx.db.patch(sendId, { items: current.items.map(row => row === item ? { ...row, state: why ? "refused" as const : "sent" as const, ...(why ? { why } : {}) } : row) });
    await ctx.scheduler.runAfter(0, internal.same.deliver, { sendId });
  },
});

const EXPIRE_BATCH = 10;

/** Shared problems that everybody was taken out of, once Undo is over. */
export const expire = internalJobMutation({
  name: "same:expire", args: {},
  handler: async ctx => {
    if (retentionHeld(process.env)) return;
    const now = Date.now();
    const empty = await ctx.db.query("sharedProblems").withIndex("by_tickets", q => q.eq("tickets", 0).lte("updatedAt", now - SAME_EMPTY_MS)).take(EXPIRE_BATCH);
    let more = empty.length === EXPIRE_BATCH;
    for (const shared of empty) {
      // Archived Tickets count as none and can come back: ask again in an hour.
      if ((await membersOf(ctx, shared._id)).length) await ctx.db.patch(shared._id, { updatedAt: now });
      else if (!await dropEmptyShared(ctx, shared._id)) more = true;
    }
    if (more) await ctx.scheduler.runAfter(0, internal.same.expire, {});
  },
});
