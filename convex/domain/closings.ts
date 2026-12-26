/**
 * The lines that go with a resolved Ticket. `applyTicketChange` writes and removes
 * them with the status change itself, so this module must not import it.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { cleanClosing, type Closing, type ClosingAuthor } from "../../shared/ticket-closing";

type Reader = Pick<QueryCtx, "db">;

const rowFor = (ctx: Reader, ticketId: Id<"tickets">, eventId: Id<"ticketEvents">) =>
  ctx.db.query("ticketClosings").withIndex("by_ticket", q => q.eq("ticketId", ticketId).eq("eventId", eventId)).unique();

export async function recordClosing(ctx: MutationCtx, input: {
  ticketId: Id<"tickets">; eventId: Id<"ticketEvents">; lines: Closing; by: ClosingAuthor;
  sessionId: Id<"sessionAdmissions">; staffId?: Id<"staff">; createdAt: number;
}) {
  const { lines, ...row } = input;
  await ctx.db.insert("ticketClosings", { ...row, ...cleanClosing(lines) });
}

/** For an Undo of the close: nobody was told. A reopened Ticket keeps its lines. */
export async function removeClosing(ctx: MutationCtx, ticketId: Id<"tickets">, eventId: Id<"ticketEvents">) {
  const row = await rowFor(ctx, ticketId, eventId);
  if (row) await ctx.db.delete(row._id);
}

/** The change that last closed the Ticket, and its lines. */
export async function lastClose(ctx: Reader, ticketId: Id<"tickets">) {
  const events = await ctx.db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).order("desc").take(50);
  const close = events.find(event => event.action === "status_changed" && event.before?.status !== "done" && event.after?.status === "done");
  return close && { at: close.createdAt, lines: await closingLines(ctx, ticketId, close._id) };
}

/** The lines that went with this close, when it has some. */
export async function closingLines(ctx: Reader, ticketId: Id<"tickets">, eventId: Id<"ticketEvents">): Promise<Closing | null> {
  const row = await rowFor(ctx, ticketId, eventId);
  return row ? { problem: row.problem, changed: row.changed, ...(row.todo ? { todo: row.todo } : {}) } : null;
}

/** The lines of the close that holds now. Taking back a reopening brings back the close before it, and its lines. */
export async function currentClosing(ctx: Reader, ticket: Pick<Doc<"tickets">, "_id" | "status">): Promise<Closing | null> {
  return ticket.status === "done" ? (await lastClose(ctx, ticket._id))?.lines ?? null : null;
}
