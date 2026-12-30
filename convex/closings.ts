import { v } from "convex/values";
import { declinedClose } from "../shared/request";
import { currentClosing, lastClose } from "./domain/closings";
import { readableTicket } from "./domain/operations";
import { fixedIn } from "./domain/versions";
import { actorQuery, staffQuery } from "./functions";

/** What was fixed, for staff and for the Ticket's own customer. */
export const forTicket = actorQuery({
  name: "closings:forTicket", args: { ticketId: v.id("tickets") },
  handler: async (ctx, { ticketId }) => {
    const ticket = await readableTicket(ctx, ctx.actor, ticketId);
    if (!ticket) return null;
    const lines = await currentClosing(ctx, ticket);
    // Closed after the customer's no: the line is the reason, and no version fixed it.
    if (lines && declinedClose(ticket)) return { ...lines, declined: true as const };
    const version = declinedClose(ticket) ? undefined : await fixedIn(ctx, ticket);
    if (!version) return lines;
    // A version alone has no lines to stand under.
    return { ...(lines ?? { problem: "", changed: "" }), version };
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
