/**
 * A Project's versions, and which of them fixed what a close closed.
 * `applyTicketChange` writes and removes a fix with the status change itself,
 * so this module must not import it.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { cleanVersionName, VERSION_NOTE } from "../../shared/versions";
import { lastClose } from "./closings";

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

/** Writes a version, or changes the day and the line of one that has this name. A line left out stays. */
export async function saveVersion(ctx: MutationCtx, input: {
  projectId: Id<"projects">; name: string; day: number; note?: string; staffId?: Id<"staff">;
}) {
  const name = cleanVersionName(input.name), note = input.note?.replace(/\s+/g, " ").trim();
  if (note && note.length > VERSION_NOTE) throw new Error("VERSION_NOTE_TOO_LONG");
  const old = await versionNamed(ctx, input.projectId, name);
  const fields = { day: input.day, ...(note === undefined ? {} : { note: note || undefined }) };
  if (old) await ctx.db.patch(old._id, fields);
  else await ctx.db.insert("projectVersions", { projectId: input.projectId, name, ...fields, staffId: input.staffId, createdAt: Date.now() });
  return { name, created: !old };
}

const fixOf = (ctx: Reader, ticketId: Id<"tickets">, eventId: Id<"ticketEvents">) =>
  ctx.db.query("versionFixes").withIndex("by_ticket", q => q.eq("ticketId", ticketId).eq("eventId", eventId)).unique();

export async function recordFix(ctx: MutationCtx, fix: { versionId: Id<"projectVersions">; ticketId: Id<"tickets">; eventId: Id<"ticketEvents"> }) {
  await ctx.db.insert("versionFixes", fix);
}

/** For an Undo of the close. */
export async function removeFix(ctx: MutationCtx, ticketId: Id<"tickets">, eventId: Id<"ticketEvents">) {
  const row = await fixOf(ctx, ticketId, eventId);
  if (row) await ctx.db.delete(row._id);
}

/** The version of the close that holds now, by name. */
export async function fixedIn(ctx: Reader, ticket: Pick<Doc<"tickets">, "_id" | "status">) {
  if (ticket.status !== "done") return undefined;
  const close = await lastClose(ctx, ticket._id);
  const fix = close && await fixOf(ctx, ticket._id, close.eventId);
  return fix ? (await ctx.db.get(fix.versionId))?.name : undefined;
}

/**
 * What a version fixed, as staff see it and news starts from: Tickets that are
 * still closed by that fix. A restricted or archived Ticket is never here.
 */
export async function fixesOf(ctx: Reader, versionId: Id<"projectVersions">) {
  const rows = await ctx.db.query("versionFixes").withIndex("by_version", q => q.eq("versionId", versionId)).take(100);
  const found = await Promise.all(rows.map(async row => {
    const ticket = await ctx.db.get(row.ticketId);
    if (!ticket || ticket.lifecycle !== "active" || ticket.status !== "done" || ticket.routingClassification?.restricted === true) return null;
    const close = await lastClose(ctx, ticket._id);
    return close?.eventId === row.eventId ? { ticket, changed: close.lines?.changed } : null;
  }));
  return found.filter(item => item !== null);
}
