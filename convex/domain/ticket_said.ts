/**
 * What was said on a Ticket, and by whom. Asked before a Ticket is given to somebody who would then read it: an Undo of
 * its last change of customer, and a person who takes their Tickets along to another one.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { ticketAsks } from "./ask_hooks";

type Reader = Pick<QueryCtx, "db">;

/**
 * Anybody wrote, answered, changed or added something after this change. Messages and answers leave the Ticket's version
 * as it was, so the version alone does not say it.
 */
export async function saidSince(ctx: Reader, ticket: Doc<"tickets">, event: Doc<"ticketEvents">) {
  const { _id: ticketId } = ticket;
  const [change, message, steps, agreement, page, asks] = await Promise.all([
    ctx.db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).order("desc").first(),
    ctx.db.query("ticketMessages").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).order("desc").first(),
    ctx.db.query("ticketStepEvents").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).order("desc").first(),
    ctx.db.query("ticketAgreements").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).order("desc").first(),
    // A new version keeps its page's row, so when it was made says nothing.
    ctx.db.query("ticketPages").withIndex("by_ticket", q => q.eq("ticketId", ticketId).eq("state", "published"))
      .filter(q => q.gt(q.field("publishedAt"), event.createdAt)).first(),
    ticketAsks(ctx, ticketId),
  ]);
  // Taking a price question back can move the Ticket out of waiting, in the same transaction as the change itself.
  const own = change?.action === "status_changed" && change.createdAt === event.createdAt && change.actorStaffId === event.actorStaffId;
  return (change?._id !== event._id && !own)
    || [message, steps, agreement].some(row => row !== null && row._creationTime > event._creationTime)
    || (agreement?.takenBackAt ?? 0) > event.createdAt || page !== null
    // Drafts, answers and changed answers all move this.
    || asks.some(ask => ask.updatedAt > event.createdAt)
    // "Yes, it is fixed" is an answer too, and has no line in the history.
    || ticket.customerCheck !== event.before?.customerCheck;
}

/** Somebody else on the customer's side sent it, wrote or answered on it, or changed its words, files or notes. */
export async function othersSaid(ctx: Reader, ticket: Doc<"tickets">, personId: Id<"customers">) {
  if (ticket.writers?.some(id => id !== personId)) return true;
  const { _id: ticketId } = ticket;
  // Not all of them are among the writers: what a LINE chat wrote is under the name of the chat's person.
  const found = await Promise.all([
    ctx.db.query("ticketMessages").withIndex("by_ticket_role_request_reply", q => q.eq("ticketId", ticketId).eq("role", "customer"))
      .filter(q => q.neq(q.field("customerId"), personId)).first(),
    ctx.db.query("questionAnswers").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).filter(q => q.neq(q.field("customerId"), personId)).first(),
    ctx.db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).filter(q => q.and(q.eq(q.field("actorRole"), "customer"),
      q.neq(q.field("actorCustomerId"), personId), q.neq(q.field("action"), "archived"), q.neq(q.field("action"), "restored"))).first(),
    ctx.db.query("annotationEvents").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).filter(q => q.and(q.eq(q.field("actorRole"), "customer"),
      q.neq(q.field("actorCustomerId"), personId))).first(),
  ]);
  return found.some(row => row !== null);
}
