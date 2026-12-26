/**
 * Audit rows name the session that made a change. A Ticket key has its own
 * session row, so everything done through it stays attributable to the staff
 * member and to that key, in every table, without a second audit path.
 */
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { T3Admission } from "../t3_identity";
import { readOnce } from "./read_once";

const PREFIX = "key:";

/** Written once per key. It is not a Convex Auth session, so no access token can name it. */
export async function keyAuditSession(ctx: MutationCtx, staff: T3Admission, selector: string) {
  const issuerId = ctx.db.normalizeId("sessionAdmissions", staff.sessionId);
  const issuer = issuerId && await ctx.db.get(issuerId);
  if (!issuer?.staffId || issuer.staffId !== staff.id) throw new Error("NAMED_STAFF_REQUIRED");
  const { userId, staffId, generation, pilotEpoch } = issuer;
  return await ctx.db.insert("sessionAdmissions", {
    authSessionId: `${PREFIX}${selector}`, method: "key", principal: "staff", userId, staffId, generation, createdAt: Date.now(),
    ...(pilotEpoch === undefined ? {} : { pilotEpoch }),
  });
}

/** The key a session belongs to, or undefined for a person who signed in. */
export const keySelector = (session: Pick<Doc<"sessionAdmissions">, "method" | "authSessionId">) =>
  session.method === "key" ? session.authSessionId.slice(PREFIX.length) : undefined;

/** Reads the key name behind an audit row, or undefined for a person who signed in. */
export function keyNameReader(ctx: Pick<QueryCtx, "db">) {
  return readOnce(async (sessionId: Doc<"ticketEvents">["sessionId"]) => {
    const id = ctx.db.normalizeId("sessionAdmissions", sessionId);
    const session = id && await ctx.db.get(id);
    const selector = session ? keySelector(session) : undefined;
    if (!selector) return undefined;
    return (await ctx.db.query("t3DoctorKeys").withIndex("by_selector", q => q.eq("selector", selector)).unique())?.machineLabel;
  });
}
