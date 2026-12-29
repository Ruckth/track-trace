/** A Project's versions, for staff. Rules live in domain/versions.ts. */
import { v } from "convex/values";
import { staffMutation, staffQuery } from "./functions";
import { readableTicket } from "./domain/operations";
import { requireUsableProject } from "./domain/projects";
import { fixesOf, saveVersion, versionsOf } from "./domain/versions";
import { formatTicketNumber } from "../shared/ticket-numbers";
import { nextVersionName } from "../shared/versions";

const project = { projectId: v.id("projects") };

/** What the close of a Ticket may pick: the latest first, none of them chosen. */
export const offered = staffQuery({
  name: "versions:offered", args: { ticketId: v.id("tickets") },
  handler: async (ctx, { ticketId }) => {
    const ticket = await readableTicket(ctx, ctx.actor, ticketId);
    return ticket ? (await versionsOf(ctx, ticket.projectId, 4)).map(item => item.name) : [];
  },
});

/** The page of versions: what each one fixed, and the name to offer for the next. */
export const list = staffQuery({
  name: "versions:list", args: project,
  handler: async (ctx, { projectId }) => {
    await requireUsableProject(ctx, ctx.actor, projectId);
    const rows = await versionsOf(ctx, projectId, 50);
    const versions = await Promise.all(rows.slice(0, 12).map(async row => ({
      name: row.name, day: row.day, note: row.note,
      fixes: (await fixesOf(ctx, row._id)).map(({ ticket, changed }) => ({
        ticketId: ticket._id, ref: formatTicketNumber(ticket.ticketNumber, ticket.projectKey), title: ticket.title, changed,
      })),
    })));
    return { next: nextVersionName(rows.map(row => row.name), Date.now()), versions };
  },
});

export const save = staffMutation({
  name: "versions:save", args: { ...project, name: v.string(), day: v.number(), note: v.optional(v.string()) },
  handler: async (ctx, { projectId, ...input }) => {
    await requireUsableProject(ctx, ctx.actor, projectId);
    const staffId = ctx.actor.staffId && ctx.db.normalizeId("staff", ctx.actor.staffId);
    return await saveVersion(ctx, { projectId, ...input, ...(staffId ? { staffId } : {}) });
  },
});
