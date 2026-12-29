/**
 * The lines that go with a resolved Ticket. `applyTicketChange` writes and removes
 * them with the status change itself, so this module must not import it.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { cleanClosing, type Closing, type ClosingAuthor } from "../../shared/ticket-closing";
import { closingHas, photoCopy, takeBack } from "./chat_pictures";

type Reader = Pick<QueryCtx, "db">;

const rowFor = (ctx: Reader, ticketId: Id<"tickets">, eventId: Id<"ticketEvents">) =>
  ctx.db.query("ticketClosings").withIndex("by_ticket", q => q.eq("ticketId", ticketId).eq("eventId", eventId)).unique();

export async function recordClosing(ctx: MutationCtx, input: {
  ticketId: Id<"tickets">; eventId: Id<"ticketEvents">; lines: Closing; by: ClosingAuthor;
  sessionId: Id<"sessionAdmissions">; staffId?: Id<"staff">; createdAt: number;
}) {
  const { lines, ...row } = input, closing = cleanClosing(lines);
  const pictures = closing.pictures;
  if (pictures) {
    const media = (await ctx.db.get(row.ticketId))!.media;
    if (!pictures.every(key => media.some(file => file.key === key && file.type.startsWith("image/")))) throw new Error("CLOSING_INVALID");
  }
  await ctx.db.insert("ticketClosings", { ...row, ...closing });
  // Copies made while the box was ticked are in use now.
  for (const key of pictures ?? []) {
    const copy = await photoCopy(ctx, row.ticketId, key);
    if (copy) await ctx.db.patch(copy._id, { expiresAt: undefined });
  }
}

/** For an Undo of the close: nobody was told. A reopened Ticket keeps its lines. */
export async function removeClosing(ctx: MutationCtx, ticketId: Id<"tickets">, eventId: Id<"ticketEvents">) {
  const row = await rowFor(ctx, ticketId, eventId);
  if (!row) return;
  await ctx.db.delete(row._id);
  // Nobody was told, so no copy stays. A photo that an earlier close also carries does.
  for (const key of row.pictures ?? []) {
    const copy = !await closingHas(ctx, ticketId, key) && await photoCopy(ctx, ticketId, key);
    if (copy) await takeBack(ctx, [copy]);
  }
}

/** The change that last closed the Ticket, and its lines. */
export async function lastClose(ctx: Reader, ticketId: Id<"tickets">) {
  const events = await ctx.db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).order("desc").take(50);
  // A close that was taken back closed nothing.
  const undone = new Set(events.flatMap(event => event.action === "status_undone" && event.sourceEventId ? [event.sourceEventId] : []));
  const close = events.find(event => event.action === "status_changed" && event.before?.status !== "done" && event.after?.status === "done" && !undone.has(event._id));
  return close && { eventId: close._id, at: close.createdAt, lines: await closingLines(ctx, ticketId, close._id) };
}

/** The lines that went with this close, when it has some. */
export async function closingLines(ctx: Reader, ticketId: Id<"tickets">, eventId: Id<"ticketEvents">): Promise<Closing | null> {
  const row = await rowFor(ctx, ticketId, eventId);
  return row ? { problem: row.problem, changed: row.changed, ...(row.todo ? { todo: row.todo } : {}), ...(row.pictures ? { pictures: row.pictures } : {}) } : null;
}

/** The lines of the close that holds now. Taking back a reopening brings back the close before it, and its lines. */
export async function currentClosing(ctx: Reader, ticket: Pick<Doc<"tickets">, "_id" | "status">): Promise<Closing | null> {
  return ticket.status === "done" ? (await lastClose(ctx, ticket._id))?.lines ?? null : null;
}
