/**
 * Notifications on staff phones. They follow the staff inbox: a row that is new for a
 * person becomes one push, and nothing is pushed that the inbox would no longer show.
 */
import { internal } from "../_generated/api";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { isNight } from "../../shared/working-hours";
import { actorOfAdmission } from "../session_auth";
import { localFixturesEnabled } from "../local_fixtures";

/** An undo inside this time sends nothing. */
export const PUSH_DELAY_MS = 10_000;
export const MAX_DEVICES = 10;
/** How long a sign-in lasts (the library's default, which auth.ts keeps). */
const SESSION_MAX_MS = 30 * 24 * 3_600_000;
/** A sign-in that ran out, rather than one that was ended. */
export const ranOut = (admission: Doc<"sessionAdmissions">) => admission._creationTime <= Date.now() - SESSION_MAX_MS;

type Reader = Pick<QueryCtx, "db">;

/** Our own keys. Without all three the switch does not appear and nothing is sent. */
export function pushConfig() {
  const publicKey = process.env.WEB_PUSH_PUBLIC_KEY, privateKey = process.env.WEB_PUSH_PRIVATE_KEY, subject = process.env.WEB_PUSH_SUBJECT;
  return publicKey && privateKey && subject ? { publicKey, privateKey, subject } : null;
}

export const devicesOf = (ctx: Reader, staffId: string) =>
  ctx.db.query("pushDevices").withIndex("by_staff", q => q.eq("staffId", staffId)).take(MAX_DEVICES);

export async function queuePush(ctx: MutationCtx, itemId: Id<"staffInbox">, staffId: string) {
  if (!pushConfig() || !await ctx.db.query("pushDevices").withIndex("by_staff", q => q.eq("staffId", staffId)).first()) return;
  await ctx.scheduler.runAfter(PUSH_DELAY_MS, internal.push.due, { itemId });
}

/** The sign-in that turned it on still stands: signing out, disabling and expiry all end it. */
export async function deviceIsLive(ctx: QueryCtx, device: Doc<"pushDevices">) {
  const admission = await ctx.db.get(device.admissionId);
  if (!admission || admission.staffId !== device.staffId || ranOut(admission)) return false;
  try { await actorOfAdmission(ctx, admission); return true; } catch { return false; }
}

/** Night in Bangkok. A browser test on this computer may run at any hour. */
export const quiet = (time: number) => isNight(time) && !(localFixturesEnabled() && process.env.WEB_PUSH_LOCAL_ANY_HOUR === "true");

/** A row made at night, or so late that its push would be: the morning tells it. */
export const forTheMorning = (item: Doc<"staffInbox">) => quiet(item._creationTime + PUSH_DELAY_MS);
