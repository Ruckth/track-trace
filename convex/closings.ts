import { v } from "convex/values";
import { currentClosing, lastClose } from "./domain/closings";
import { readableTicket } from "./domain/operations";
import { actorQuery, staffQuery } from "./functions";

/** What was fixed, for staff and for the Ticket's own customer. */
export const forTicket = actorQuery({
  name: "closings:forTicket", args: { ticketId: v.id("tickets") },
  handler: async (ctx, { ticketId }) => {
    const ticket = await readableTicket(ctx, ctx.actor, ticketId);
    return ticket ? await currentClosing(ctx, ticket) : null;
  },
});

/** What was done the last time, for staff on an issue that came back. */
export const lastTime = staffQuery({
  name: "closings:lastTime", args: { ticketId: v.id("tickets") },
  handler: async (ctx, { ticketId }) => {
    const ticket = await readableTicket(ctx, ctx.actor, ticketId);
    return ticket && ticket.status !== "done" ? (await lastClose(ctx, ticketId))?.lines ?? null : null;
  },
});
