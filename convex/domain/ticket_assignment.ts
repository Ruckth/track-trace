import { notifyAssignee, passOnQuestions, passOnReplies } from "./staff_inbox";
import { openForStaff } from "./shop_rewards";
import { v } from "convex/values";
import { requireCurrentVersion } from "../../shared/ticket-state";
import { todayKeys } from "../../shared/ticket-queue";
import { countLoad } from "./staff_load";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { keyNameReader } from "./key_audit";
import { mutationOperation, queryOperation, type MutationAccess } from "./operation";
import { findUsableProject, requireUsableProject } from "./projects";
import { requireRoutingStaff, routingStaffForSession, routingStaffReader, type RoutingDb } from "./routing_identity";
import { currentRoutingPolicy, eligibleStaff, rosterFor, type Policy } from "./routing_policy";

async function activeRoutingTicket(ctx: RoutingDb, ticketId: Id<"tickets">) {
  const ticket = await ctx.db.get(ticketId);
  if (!ticket || ticket.lifecycle !== "active") throw new Error("TICKET_UNAVAILABLE");
  return ticket;
}

/** Named staff who may use the Project of this active Ticket, with both. */
export async function staffOnRoutingTicket(ctx: MutationAccess, ticketId: Id<"tickets">) {
  const staff = await requireRoutingStaff(ctx, ctx.session);
  const ticket = await activeRoutingTicket(ctx, ticketId);
  await requireUsableProject(ctx, ctx.actor, ticket.projectId);
  return { staff, ticket };
}

type WriteAssignment = {
  area?: string; assignee?: string; held: boolean; staffId: string;
};

/** Shared by direct human edits and human acceptance of a routing suggestion. */
export async function assignManually(ctx: MutationCtx & { session: Doc<"sessionAdmissions"> }, ticket: Doc<"tickets">, policy: Policy, expectedVersion: number, input: WriteAssignment, now: number) {
  const version = requireCurrentVersion(ticket, expectedVersion) + 1;
  const roster = rosterFor(policy, input.area);
  const retainingAssignee = input.area === ticket.assignment?.area && input.assignee === ticket.assigneeStaffId;
  if (!retainingAssignee) {
    if (input.area !== undefined && !roster) throw new Error("UNKNOWN_ROUTING_CODE");
    if (input.assignee !== undefined && ((roster && !roster.includes(input.assignee))
      || !await eligibleStaff(ctx, ticket.projectId, input.assignee, now))) throw new Error("INELIGIBLE_ASSIGNEE");
  }
  // Releasing a hold alone resumes eligibility. A deliberate area/assignee
  // change stays authoritative, including when the staff member unassigns.
  const manualOverride = !retainingAssignee || ticket.assignment?.manualOverride === true;
  const after = { ...input, manualOverride, source: "manual" as const, version };
  const eventId = await ctx.db.insert("ticketAssignmentEvents", {
    projectId: ticket.projectId, ticketId: ticket._id, before: ticket.assignment, after,
    staffId: input.staffId, sessionId: ctx.session._id, source: after.source, version, createdAt: now,
    previousAssigneeEventId: ticket.assigneeEventId,
  });
  // A changed assignee begins a new interval; items from an earlier one (A to B to A) stay hidden.
  const assigneeChanged = input.assignee !== ticket.assigneeStaffId;
  await ctx.db.patch(ticket._id, {
    assignment: after, assigneeStaffId: input.assignee, version, updatedAt: now,
    ...(assigneeChanged ? { assigneeEventId: input.assignee === undefined ? undefined : eventId } : {}),
    ...todayKeys({ ...ticket, assigneeStaffId: input.assignee, updatedAt: now }),
  });
  await countLoad(ctx, ticket, { ...ticket, assigneeStaffId: input.assignee });
  if (assigneeChanged) await passOnQuestions(ctx, ticket._id);
  if (input.assignee && assigneeChanged) {
    await notifyAssignee(ctx, ticket, input.assignee, eventId);
    const assigneeId = ctx.db.normalizeId("staff", input.assignee);
    if (assigneeId) await openForStaff(ctx, assigneeId, now, ticket._id);
  }
  return { version, eventId };
}

export const assign = mutationOperation({
  args: {
    ticketId: v.id("tickets"), expectedVersion: v.number(),
    area: v.optional(v.string()), assignee: v.optional(v.string()), held: v.boolean(),
  },
  handler: async (ctx, { ticketId, expectedVersion, area, assignee, held }) => {
    const { staff, ticket } = await staffOnRoutingTicket(ctx, ticketId);
    const policy = await currentRoutingPolicy(ctx, ticket.projectId);
    return await assignManually(ctx, ticket, policy, expectedVersion, { area, assignee, held, staffId: staff.staffId }, Date.now());
  },
});

/** Puts back who and what the Ticket was assigned to, while this is still its latest change. */
export const undoAssign = mutationOperation({
  args: { eventId: v.id("ticketAssignmentEvents") },
  handler: async (ctx, { eventId }) => {
    const staff = await requireRoutingStaff(ctx, ctx.session);
    const event = await ctx.db.get(eventId);
    if (!event) throw new Error("TICKET_UNAVAILABLE");
    const ticket = await activeRoutingTicket(ctx, event.ticketId);
    await requireUsableProject(ctx, ctx.actor, ticket.projectId);
    const version = requireCurrentVersion(ticket, event.version) + 1;
    const now = Date.now();
    await ctx.db.insert("ticketAssignmentEvents", {
      projectId: ticket.projectId, ticketId: ticket._id, before: ticket.assignment,
      after: { ...(event.before ?? { held: false, source: "manual" as const }), staffId: staff.staffId, version },
      staffId: staff.staffId, sessionId: ctx.session._id, source: "manual", version, createdAt: now,
      previousAssigneeEventId: ticket.assigneeEventId,
    });
    // The earlier assignee gets their own interval back: nothing they already heard is sent again.
    await ctx.db.patch(ticket._id, {
      assignment: event.before, assigneeStaffId: event.before?.assignee, assigneeEventId: event.previousAssigneeEventId, version, updatedAt: now,
      ...todayKeys({ ...ticket, assigneeStaffId: event.before?.assignee, updatedAt: now }),
    });
    await countLoad(ctx, ticket, { ...ticket, assigneeStaffId: event.before?.assignee });
    if (event.before?.assignee !== ticket.assigneeStaffId) {
      await passOnReplies(ctx, ticket._id, event.createdAt);
      await passOnQuestions(ctx, ticket._id);
    }
    return { version };
  },
});

export const getAssignment = queryOperation({
  args: { ticketId: v.id("tickets") },
  handler: async (ctx, { ticketId }) => {
    const staff = await routingStaffForSession(ctx, ctx.session);
    if (!staff?.active) return null;
    const ticket = await ctx.db.get(ticketId);
    if (!ticket || ticket.lifecycle === "purging" || !await findUsableProject(ctx, ctx.actor, ticket.projectId)) return null;
    const staffById = routingStaffReader(ctx);
    const [events, person, policy] = await Promise.all([
      ctx.db.query("ticketAssignmentEvents").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).order("desc").take(20),
      ticket.assigneeStaffId ? staffById(ticket.assigneeStaffId) : null,
      currentRoutingPolicy(ctx, ticket.projectId),
    ]);
    const keyName = keyNameReader(ctx);
    return {
      version: ticket.version, value: ticket.assignment, classification: ticket.routingClassification,
      assigneeName: person?.name,
      needsReview: ticket.lifecycle === "active" && ticket.assigneeStaffId !== undefined && (
        !!ticket.assignment?.area && !(rosterFor(policy, ticket.assignment.area) ?? []).includes(ticket.assigneeStaffId)
        // eslint-disable-next-line local/no-clock-in-queries -- the check that assigning makes; here only a notice depends on it
        || !await eligibleStaff(ctx, ticket.projectId, ticket.assigneeStaffId, Date.now())
      ),
      events: await Promise.all(events.map(async event => ({
        id: event._id, date: event.createdAt, source: event.source, area: event.after.area,
        held: event.after.held, reviewer: (await staffById(event.staffId))?.name,
        keyName: event.sessionId && await keyName(event.sessionId),
        assignee: event.after.assignee ? (await staffById(event.after.assignee))?.name : undefined,
      }))),
    };
  },
});
