import { v } from "convex/values";
import { currentClosing } from "./domain/closings";
import { readableTicket } from "./domain/operations";
import { actorQuery } from "./functions";

/** What was fixed, for staff and for the Ticket's own customer. */
export const forTicket = actorQuery({
  name: "closings:forTicket", args: { ticketId: v.id("tickets") },
  handler: async (ctx, { ticketId }) => {
    const ticket = await readableTicket(ctx, ctx.actor, ticketId);
    return ticket ? await currentClosing(ctx, ticket) : null;
  },
});
