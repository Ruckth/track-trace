import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import { namedStaffMutation, namedStaffQuery } from "./functions";
import { keyIssuanceAvailable, t3Runtime, ticketKeyRuntime } from "./t3_config";
import { t3Identity } from "./t3_identity";
import {
  describeKey, isTicketKey, issueDoctorKey, issueTicketKey, ownedKey, prepareDoctorKey, prepareTicketKey, revokeKey, rotatableKey, t3Projects,
  type DoctorKey, type TicketKey,
} from "./domain/t3_keys";
import { ticketKeyPermission } from "./schema";
import { t3ProofIntent, TICKET_MCP_PATH } from "../shared/t3-doctor";

export const settings = namedStaffQuery({
  name: "t3_keys:settings",
  args: {},
  handler: async (ctx) => {
    const runtime = t3Runtime();
    const tickets = ticketKeyRuntime();
    return {
      account: ctx.namedStaff.account, owner: ctx.namedStaff.role === "owner",
      release: runtime?.release ?? null, issuing: runtime?.issuing ?? false,
      ticketKeys: tickets ? { mcpUrl: `${tickets.deployment}${TICKET_MCP_PATH}` } : null,
      projects: keyIssuanceAvailable() ? await t3Projects(ctx, ctx.namedStaff) : [],
    };
  },
});

export const keys = namedStaffQuery({
  name: "t3_keys:keys",
  args: { team: v.boolean(), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { team, paginationOpts }) => {
    const staff = ctx.namedStaff;
    if (team && staff.role !== "owner") throw new Error("OWNER_REQUIRED");
    const all = ctx.db.query("t3DoctorKeys");
    const query = team ? all : all.withIndex("by_staff_created", q => q.eq("staffId", staff.id));
    const page = await query.order("desc").paginate({ ...paginationOpts, numItems: Math.min(paginationOpts.numItems, 20) });
    return { ...page, page: await Promise.all(page.page.map(async row => ({ ...await describeKey(ctx, row), own: row.staffId === staff.id }))) };
  },
});

export const change = namedStaffMutation({
  name: "t3_keys:change",
  args: {
    change: v.union(
      v.object({ kind: v.literal("issue-ticket"), projectId: v.id("projects"), machineLabel: v.string(), days: v.number(), permission: ticketKeyPermission }),
      v.object({ kind: v.literal("issue"), projectId: v.id("projects"), hostId: v.string(), machineLabel: v.string(),
        days: v.number(), releaseId: v.string(), combinationId: v.string() }),
      v.object({ kind: v.literal("rotate"), keyId: v.id("t3DoctorKeys"), days: v.optional(v.number()) }),
      v.object({ kind: v.literal("revoke"), keyId: v.id("t3DoctorKeys") }),
    ),
    proof: v.object({ challengeId: v.string(), code: v.string() }),
  },
  handler: async (ctx, { change, proof }) => {
    const staff = ctx.namedStaff;
    const consume = () => t3Identity.consume(ctx, staff, { ...proof, ...t3ProofIntent(change) });
    if (change.kind === "revoke") {
      const row = await ownedKey(ctx, change.keyId, staff, true);
      if (!await consume()) return { ok: false as const };
      await revokeKey(ctx, row, staff);
      return { ok: true as const };
    }
    const ticketKey = async (input: Parameters<typeof prepareTicketKey>[2], previous?: TicketKey) => {
      const runtime = ticketKeyRuntime();
      if (!runtime) throw new Error("DOCTOR_ISSUANCE_UNAVAILABLE");
      const key = await prepareTicketKey(ctx, staff, input, previous);
      return await consume() ? await issueTicketKey(ctx, staff, runtime, key, previous) : { ok: false as const };
    };
    const doctorKey = async (input: Parameters<typeof prepareDoctorKey>[3], previous?: DoctorKey) => {
      const runtime = t3Runtime();
      if (!runtime?.issuing) throw new Error("DOCTOR_ISSUANCE_UNAVAILABLE");
      const key = await prepareDoctorKey(ctx, staff, runtime, input, previous);
      return await consume() ? await issueDoctorKey(ctx, staff, runtime, key, previous) : { ok: false as const };
    };
    if (change.kind === "issue-ticket") return await ticketKey(change);
    if (change.kind === "issue") return await doctorKey(change);
    // A replacement keeps the name, Project and permission of the key it replaces.
    const previous = await rotatableKey(ctx, change.keyId, staff);
    return isTicketKey(previous) ? await ticketKey({ ...previous, days: change.days }, previous) : await doctorKey({ ...previous, days: change.days }, previous);
  },
});
