/**
 * A Project's versions, and which of them fixed what a close closed.
 * `applyTicketChange` writes and removes a fix with the status change itself,
 * so this module must not import it.
 */
import type { PaginationOptions } from "convex/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { declinedClose } from "../../shared/request";
import { cleanVersionName, VERSION_NOTE } from "../../shared/versions";
import { closingLines, lastClose } from "./closings";

type Reader = Pick<QueryCtx, "db">;

export const versionNamed = (ctx: Reader, projectId: Id<"projects">, name: string) =>
  ctx.db.query("projectVersions").withIndex("by_name", q => q.eq("projectId", projectId).eq("name", name.trim())).unique();

/** Newest day first. */
export const versionsOf = (ctx: Reader, projectId: Id<"projects">, limit: number) =>
  ctx.db.query("projectVersions").withIndex("by_day", q => q.eq("projectId", projectId)).order("desc").take(limit);

export async function requireVersion(ctx: Reader, projectId: Id<"projects">, name: string) {
  const version = await versionNamed(ctx, projectId, name);
  if (!version) throw new Error("VERSION_UNKNOWN");
  return version;
}

/**
 * Writes a new version. With `change`, changes the day and the line of one that
 * is there; a line left out stays. Writing never changes one by accident: two
 * people can be offered the same number at the same moment.
 */
export async function saveVersion(ctx: MutationCtx, input: {
  projectId: Id<"projects">; name: string; day: number; note?: string; staffId?: Id<"staff">; change?: boolean;
}) {
  const name = cleanVersionName(input.name), note = input.note?.replace(/\s+/g, " ").trim();
  if (note && note.length > VERSION_NOTE) throw new Error("VERSION_NOTE_TOO_LONG");
  const old = await versionNamed(ctx, input.projectId, name);
  if (old && !input.change) throw new Error("VERSION_EXISTS");
  if (!old && input.change) throw new Error("VERSION_UNKNOWN");
  const fields = { day: input.day, ...(note === undefined ? {} : { note: note || undefined }) };
  if (old) await ctx.db.patch(old._id, fields);
  else await ctx.db.insert("projectVersions", { projectId: input.projectId, name, ...fields, staffId: input.staffId, createdAt: Date.now() });
  return { name, created: !old };
}

/** A restricted or archived Ticket is never listed, nor counted, and a Request closed after a no was not fixed. */
const listable = (ticket: Doc<"tickets">) =>
  ticket.lifecycle === "active" && ticket.status === "done" && ticket.routingClassification?.restricted !== true && !declinedClose(ticket);

async function count(ctx: MutationCtx, versionId: Id<"projectVersions">, by: 1 | -1) {
  const version = await ctx.db.get(versionId);
  if (version) await ctx.db.patch(versionId, { fixes: Math.max(0, (version.fixes ?? 0) + by) });
}

/** Keeps each version's number right after a Ticket was resolved, reopened, archived, restored or restricted, or a resolved one changed its kind. */
export async function recountFixes(ctx: MutationCtx, ticketId: Id<"tickets">) {
  const rows = await ctx.db.query("versionFixes").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(50);
  if (!rows.length) return;
  const ticket = await ctx.db.get(ticketId);
  const close = ticket && listable(ticket) ? await lastClose(ctx, ticketId) : undefined;
  for (const row of rows) {
    const counted = row.eventId === close?.eventId;
    if (counted === (row.counted === true)) continue;
    await ctx.db.patch(row._id, { counted });
    await count(ctx, row.versionId, counted ? 1 : -1);
  }
}

const fixOf = (ctx: Reader, ticketId: Id<"tickets">, eventId: Id<"ticketEvents">) =>
  ctx.db.query("versionFixes").withIndex("by_ticket", q => q.eq("ticketId", ticketId).eq("eventId", eventId)).unique();

export async function recordFix(ctx: MutationCtx, fix: { versionId: Id<"projectVersions">; ticketId: Id<"tickets">; eventId: Id<"ticketEvents"> }) {
  await ctx.db.insert("versionFixes", fix);
}

/** For an Undo of the close. */
export async function removeFix(ctx: MutationCtx, ticketId: Id<"tickets">, eventId: Id<"ticketEvents">) {
  const row = await fixOf(ctx, ticketId, eventId);
  if (!row) return;
  if (row.counted) await count(ctx, row.versionId, -1);
  await ctx.db.delete(row._id);
}

/** The version of the close that holds now, by name. */
export async function fixedIn(ctx: Reader, ticket: Pick<Doc<"tickets">, "_id" | "status">) {
  if (ticket.status !== "done") return undefined;
  const close = await lastClose(ctx, ticket._id);
  return close && await versionOfClose(ctx, ticket._id, close.eventId);
}

/** The version that one close was said to be fixed in. */
export async function versionOfClose(ctx: Reader, ticketId: Id<"tickets">, eventId: Id<"ticketEvents">) {
  const fix = await fixOf(ctx, ticketId, eventId);
  return fix ? (await ctx.db.get(fix.versionId))?.name : undefined;
}

/**
 * A page of what a version fixed, the latest first: Tickets that are still closed
 * by that fix. A restricted or archived Ticket is never here.
 */
export async function fixesOf(ctx: Reader, versionId: Id<"projectVersions">, paginationOpts: PaginationOptions) {
  const rows = await ctx.db.query("versionFixes").withIndex("by_version", q => q.eq("versionId", versionId).eq("counted", true))
    .order("desc").paginate(paginationOpts);
  const found = await Promise.all(rows.page.map(async row => {
    const ticket = await ctx.db.get(row.ticketId);
    return ticket && listable(ticket) ? { ticket, changed: (await closingLines(ctx, ticket._id, row.eventId))?.changed } : null;
  }));
  return { ...rows, page: found.filter(item => item !== null) };
}
