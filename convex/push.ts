/** Turning notifications on and off, and deciding what is sent. Sending itself is in push_actions.ts. */
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import type { Doc, Id } from "./_generated/dataModel";
import { devicesOf, deviceIsLive, forTheMorning, MAX_DEVICES, PUSH_DELAY_MS, pushConfig, quiet, ranOut } from "./domain/push";
import { visibleStaffInboxTicket } from "./domain/staff_inbox";
import { routingStaffForSession } from "./domain/routing_identity";
import { internalJobMutation, internalJobQuery, staffMutation, staffQuery } from "./functions";
import { localFixturesEnabled } from "./local_fixtures";
import { pushAddressAllowed } from "../shared/push-endpoint";
import { pushWords, type PushKind } from "../shared/push-messages";
import { formatTicketNumber } from "../shared/ticket-numbers";
import { nightBefore, NIGHT } from "../shared/working-hours";
import { bangkokDay } from "../shared/planned-day";
import type { requireActor } from "./session_auth";

const language = v.union(v.literal("en"), v.literal("th"));

type Access = Awaited<ReturnType<typeof requireActor>>;
async function me(ctx: QueryCtx & Access) {
  const staff = await routingStaffForSession(ctx, ctx.session);
  return staff?.active ? staff.staffId : null;
}
const deviceAt = (ctx: QueryCtx, endpoint: string) => ctx.db.query("pushDevices").withIndex("by_endpoint", q => q.eq("endpoint", endpoint)).first();

/** This person's devices, or nothing where no keys are set. `endpoint` is the one of the browser that asks. */
export const state = staffQuery({
  name: "push:state", args: { endpoint: v.optional(v.string()) },
  handler: async (ctx, { endpoint }) => {
    const staffId = await me(ctx), config = pushConfig();
    if (!staffId || !config) return null;
    const devices = await Promise.all((await devicesOf(ctx, staffId)).map(async device => ({
      id: device._id, label: device.label, addedAt: device._creationTime,
      current: device.endpoint === endpoint, live: await deviceIsLive(ctx, device),
    })));
    return { publicKey: config.publicKey, devices };
  },
});

const KEY = /^[A-Za-z0-9_-]+={0,2}$/;

export const register = staffMutation({
  name: "push:register", args: { endpoint: v.string(), p256dh: v.string(), auth: v.string(), label: v.string(), language },
  handler: async (ctx, args) => {
    const staffId = await me(ctx);
    if (!staffId || !pushConfig()) throw new Error("NAMED_STAFF_REQUIRED");
    if (!pushAddressAllowed(args.endpoint, localFixturesEnabled()) || !KEY.test(args.p256dh) || args.p256dh.length < 80 || args.p256dh.length > 100
      || !KEY.test(args.auth) || args.auth.length < 20 || args.auth.length > 30) throw new Error("INVALID_INPUT");
    // One browser is one device, whoever used it before.
    const before = await deviceAt(ctx, args.endpoint);
    if (before) await ctx.db.delete(before._id);
    const mine = await devicesOf(ctx, staffId);
    for (const old of mine.slice(0, Math.max(0, mine.length - MAX_DEVICES + 1))) await ctx.db.delete(old._id);
    await ctx.db.insert("pushDevices", { ...args, label: args.label.slice(0, 60), staffId, admissionId: ctx.session._id });
  },
});

/**
 * The browser that asks, after it loaded the staff workspace. Its address is a secret that only the browser
 * and this table hold (no query gives one out), so whoever sends it is at that browser.
 *
 * Another person's device there is removed: their Ticket titles must not show while this one works. The
 * person's own, turned on under a sign-in that ran out, is carried on by this one. One whose sign-in was
 * ended, by the app or by disabling, stays ended and the person turns it on again.
 */
export const renew = staffMutation({
  name: "push:renew", args: { endpoint: v.string(), language },
  handler: async (ctx, args) => {
    const staffId = await me(ctx), device = await deviceAt(ctx, args.endpoint);
    if (!staffId || !device) return false;
    if (device.staffId !== staffId) {
      await ctx.db.delete(device._id);
      return false;
    }
    if (device.admissionId !== ctx.session._id) {
      const before = await ctx.db.get(device.admissionId);
      // Ended first, then age: an ended sign-in does not become one that ran out by getting old.
      const ended = !before || before.revokedAt !== undefined || before.generation !== ctx.session.generation;
      if (ended || !ranOut(before) && !await deviceIsLive(ctx, device)) {
        await ctx.db.delete(device._id);
        return false;
      }
    }
    if (device.admissionId !== ctx.session._id || device.language !== args.language) await ctx.db.patch(device._id, { admissionId: ctx.session._id, language: args.language });
    return true;
  },
});

async function removeOwn(ctx: MutationCtx & Access, device: Doc<"pushDevices"> | null) {
  if (device && device.staffId === await me(ctx)) await ctx.db.delete(device._id);
}

export const remove = staffMutation({
  name: "push:remove", args: { id: v.id("pushDevices") },
  handler: async (ctx, { id }) => await removeOwn(ctx, await ctx.db.get(id)),
});

export const removeThis = staffMutation({
  name: "push:removeThis", args: { endpoint: v.string() },
  handler: async (ctx, { endpoint }) => await removeOwn(ctx, await deviceAt(ctx, endpoint)),
});

/** What the row is about, while its person can still see it unread. A closed pilot shows nothing. */
async function stillMatters(ctx: QueryCtx, item: Doc<"staffInbox">) {
  if (item.readAt !== undefined) return null;
  try { return await visibleStaffInboxTicket(ctx, item, item.staffId); }
  catch (error) {
    if (error instanceof Error && (error.message === "PILOT_UNAVAILABLE" || error.message === "PILOT_CAPABILITY_DISABLED")) return null;
    throw error;
  }
}

async function toDevices(ctx: MutationCtx, item: Doc<"staffInbox">) {
  for (const device of await devicesOf(ctx, item.staffId)) {
    await ctx.scheduler.runAfter(0, internal.push_actions.send, { itemId: item._id, deviceId: device._id, attempt: 0 });
  }
}

export const due = internalJobMutation({
  name: "push:due", args: { itemId: v.id("staffInbox") },
  handler: async (ctx, { itemId }) => {
    const item = await ctx.db.get(itemId);
    // One that runs late, into the night, is held by the send itself until the morning.
    if (item && !forTheMorning(item) && await stillMatters(ctx, item)) await toDevices(ctx, item);
  },
});

/** At 8:00: one person at a time, one push for each thing the night brought that still matters. */
export const morning = internalJobMutation({
  name: "push:morning", args: { after: v.optional(v.string()) },
  handler: async (ctx, { after }) => {
    const now = Date.now();
    if (!pushConfig() || quiet(now)) return;
    const device = await ctx.db.query("pushDevices").withIndex("by_staff", q => q.gt("staffId", after ?? "")).first();
    if (!device) return;
    const rows = await ctx.db.query("staffInbox").withIndex("by_staff_read", q =>
      q.eq("staffId", device.staffId).eq("readAt", undefined).gte("_creationTime", nightBefore(now) - PUSH_DELAY_MS)).order("desc").take(100);
    const told = new Set<string>();
    for (const item of rows) {
      const about: string = item.ticketId ?? item.noticeId ?? item.questionId ?? item.kind ?? item._id;
      if (!forTheMorning(item) || told.has(about) || !await stillMatters(ctx, item)) continue;
      told.add(about);
      await toDevices(ctx, item);
    }
    await ctx.scheduler.runAfter(0, internal.push.morning, { after: device.staffId });
  },
});

const TITLE = 80;
const short = (text: string) => text.length > TITLE ? `${text.slice(0, TITLE - 1)}…` : text;
const kindOf = (item: Doc<"staffInbox">): PushKind => item.category === "reply" ? item.event ?? "reply"
  : item.category !== "nudge" ? item.category : item.kind === "untaken_owner" ? "untaken" : item.kind!;

/** The words of one push: kind, reference and title. A Restricted Ticket shows its reference and nothing else. */
async function words(ctx: QueryCtx, item: Doc<"staffInbox">, ticket: Doc<"tickets"> | null, locale: "en" | "th") {
  const kind = pushWords[locale][kindOf(item)];
  const projectKey = ticket?.projectKey ?? (await ctx.db.get(item.projectId))?.key ?? "";
  if (!ticket) {
    const line = item.kind === "line_waiting" || item.kind === "line_question" || item.kind === "news_late";
    return { title: kind, body: projectKey, url: `${line ? "/staff/settings/line" : "/staff"}?project=${projectKey}` };
  }
  const reference = formatTicketNumber(ticket.ticketNumber, projectKey);
  const url = `/staff?project=${projectKey}&ticket=${ticket._id}${item.noteId ? `&note=${item.noteId}` : ""}`;
  return ticket.routingClassification?.restricted === true || ticket.lifecycle !== "active" ? { title: reference, body: "", url }
    : { title: `${reference} · ${short(ticket.title)}`, body: kind, url };
}

/** Everything is checked again just before sending: what changed since sends nothing. */
export const prepare = internalJobQuery({
  name: "push:prepare", args: { itemId: v.id("staffInbox"), deviceId: v.id("pushDevices") },
  handler: async (ctx, { itemId, deviceId }) => {
    // eslint-disable-next-line local/no-clock-in-queries -- checked right before the send, so that nothing goes out at night
    const now = Date.now();
    const [item, device] = await Promise.all([ctx.db.get(itemId), ctx.db.get(deviceId)]);
    if (!pushConfig() || quiet(now) || !item || !device || device.staffId !== item.staffId || !await deviceIsLive(ctx, device)) return null;
    const found = await stillMatters(ctx, item);
    if (!found) return null;
    const ticketId: Id<"tickets"> | undefined = item.ticketId ?? ("question" in found ? found.question?.ticketId : undefined);
    const ticket = ticketId ? await ctx.db.get(ticketId) : null;
    return {
      subscription: { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
      message: { ...await words(ctx, item, ticket, device.language), tag: item._id },
      // A push service keeps it for a phone that is off, but never into the night.
      ttl: Math.max(60, Math.floor((bangkokDay(now) + NIGHT.from * 3_600_000 - now) / 1000)),
    };
  },
});

/** The push service says the address is gone: the browser stopped asking. */
export const gone = internalJobMutation({
  name: "push:gone", args: { deviceId: v.id("pushDevices") },
  handler: async (ctx, { deviceId }) => { if (await ctx.db.get(deviceId)) await ctx.db.delete(deviceId); },
});
