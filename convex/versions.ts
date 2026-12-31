/** A Project's versions, for staff. Rules live in domain/versions.ts. */
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import type { LiveActor } from "./authz";
import { staffMutation, staffQuery } from "./functions";
import { readableTicket } from "./domain/operations";
import { requireUsableProject } from "./domain/projects";
import { fixesOf, saveVersion, versionsOf } from "./domain/versions";
import { formatTicketNumber } from "../shared/ticket-numbers";
import { nextVersionName } from "../shared/versions";

const project = { projectId: v.id("projects") };
/** How many of a version's Tickets are read at once. */
const FIXES_PAGE = 50;

/** What the close of a Ticket may pick: the latest first, none of them chosen. */
export const offered = staffQuery({
  name: "versions:offered", args: { ticketId: v.id("tickets") },
  handler: async (ctx, { ticketId }) => {
    const ticket = await readableTicket(ctx, ctx.actor, ticketId);
    return ticket ? (await versionsOf(ctx, ticket.projectId, 4)).map(item => item.name) : [];
  },
});

/** Whether a close in this Project has a version to pick. */
export const used = staffQuery({
  name: "versions:used", args: project,
  handler: async (ctx, { projectId }) => {
    await requireUsableProject(ctx, ctx.actor, projectId);
    return (await versionsOf(ctx, projectId, 1)).length > 0;
  },
});

/** The page of versions, each with its number of Tickets, and the name to offer for the next. */
export const list = staffQuery({
  name: "versions:list", args: { ...project, /** The reader's month, for the next name: any time in it. */ month: v.optional(v.number()) },
  handler: async (ctx, { projectId, month }) => {
    await requireUsableProject(ctx, ctx.actor, projectId);
    const rows = await versionsOf(ctx, projectId, 50);
    const versions = rows.map(row => ({ versionId: row._id, name: row.name, day: row.day, note: row.note, fixes: row.fixes ?? 0 }));
    // eslint-disable-next-line local/no-clock-in-queries -- only for a tab from before the screen sent its month
    return { next: nextVersionName(rows.map(row => row.name), month ?? Date.now()), versions };
  },
});

/** What one version fixed, asked for when it is opened. */
export const fixes = staffQuery({
  name: "versions:fixes", args: { versionId: v.id("projectVersions"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, { versionId, paginationOpts }) => {
    const version = await ctx.db.get(versionId);
    if (!version) return { page: [], isDone: true, continueCursor: "" };
    await requireUsableProject(ctx, ctx.actor, version.projectId);
    const found = await fixesOf(ctx, versionId, { ...paginationOpts, numItems: Math.min(paginationOpts.numItems, FIXES_PAGE) });
    return { ...found, page: found.page.map(({ ticket, changed }) =>
      ({ ticketId: ticket._id, ref: formatTicketNumber(ticket.ticketNumber, ticket.projectKey), title: ticket.title, changed })) };
  },
});

const written = { ...project, name: v.string(), day: v.number(), note: v.optional(v.string()) };
type Written = { projectId: Id<"projects">; name: string; day: number; note?: string };

async function write(ctx: MutationCtx & { actor: LiveActor }, { projectId, ...input }: Written, change: boolean) {
  await requireUsableProject(ctx, ctx.actor, projectId);
  const staffId = ctx.actor.role === "staff" && ctx.actor.staffId ? ctx.db.normalizeId("staff", ctx.actor.staffId) : null;
  return await saveVersion(ctx, { projectId, ...input, change, ...(staffId ? { staffId } : {}) });
}

/** A new version. One that has this name already is left as it is. */
export const add = staffMutation({ name: "versions:add", args: written, handler: async (ctx, args) => await write(ctx, args, false) });

/** The day and the line of a version that is there. */
export const change = staffMutation({ name: "versions:change", args: written, handler: async (ctx, args) => await write(ctx, args, true) });
