/**
 * Audit rows name the session that made a change. A Ticket key has its own
 * session row, so everything done through it stays attributable to the staff
 * member and to that key, in every table, without a second audit path.
 */
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { T3Admission } from "../t3_identity";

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

/** Reads the key name behind an audit row, or undefined for a person who signed in. */
export function keyNameReader(ctx: Pick<QueryCtx, "db">) {
  const names = new Map<string, Promise<string | undefined>>();
  async function read(sessionId: string) {
    const id = ctx.db.normalizeId("sessionAdmissions", sessionId);
    const session = id && await ctx.db.get(id);
    if (session?.method !== "key") return undefined;
    const selector = session.authSessionId.slice(PREFIX.length);
    return (await ctx.db.query("t3DoctorKeys").withIndex("by_selector", q => q.eq("selector", selector)).unique())?.machineLabel;
  }
  return (sessionId: Doc<"ticketEvents">["sessionId"]) => {
    let name = names.get(sessionId);
    if (!name) names.set(sessionId, name = read(sessionId));
    return name;
  };
}
