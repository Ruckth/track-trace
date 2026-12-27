/** What was agreed about an issue, for staff and for the Ticket's own customer. Only the chat writes one. */
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { agreementsOf, agreementView, currentAgreement } from "./domain/agreements";
import { lineTalkEnabled, queueLineNews } from "./domain/line_news";
import { lineWriterReader } from "./domain/line_people";
import { readableTicket } from "./domain/operations";
import { actorQuery, staffMutation } from "./functions";

/** A Ticket rarely has more than a few; the newest tell the story. */
const SHOWN = 20;

export const forTicket = actorQuery({
  name: "agreements:forTicket", args: { ticketId: v.id("tickets") },
  handler: async (ctx, { ticketId }) => {
    const ticket = await readableTicket(ctx, ctx.actor, ticketId);
    if (!ticket) return null;
    // The customer reads what holds now; staff also what came before.
    const current = await currentAgreement(ctx, ticketId);
    const rows = ctx.actor.role === "staff" ? await agreementsOf(ctx, ticketId).take(SHOWN) : current ? [current] : [];
    // Staff also see whether who confirmed is our own team by now, or can be marked so.
    const writer = ctx.actor.role === "staff" ? lineWriterReader(ctx) : undefined;
    return {
      current: current?._id ?? null,
      rows: await Promise.all(rows.map(async row => {
        const who = await writer?.person(row.personId);
        return { ...await agreementView(ctx, row), lineTeam: who?.lineTeam, linePerson: who?.linePerson };
      })),
    };
  },
});

type Staff = Parameters<typeof readableTicket>[1];
/** The newest agreement of a Ticket this person may change. An older one is history and stays as it is. */
async function newestOf(ctx: MutationCtx, actor: Staff, agreementId: Id<"ticketAgreements">) {
  const row = await ctx.db.get(agreementId), ticket = row && await readableTicket(ctx, actor, row.ticketId);
  if (!row || ticket?.lifecycle !== "active") return null;
  return (await agreementsOf(ctx, row.ticketId).first())?._id === row._id ? { row, ticket } : null;
}

/** The chat hears it in one line, after the waiting time in which Undo sends nothing. */
async function tellChat(ctx: MutationCtx, ticket: Doc<"tickets">, agreementId: Id<"ticketAgreements">) {
  if (await lineTalkEnabled(ctx)) await queueLineNews(ctx, ticket, { kind: "unagreed", agreementId });
}

export const takeBack = staffMutation({
  name: "agreements:takeBack", args: { agreementId: v.id("ticketAgreements") },
  handler: async (ctx, { agreementId }) => {
    const found = await newestOf(ctx, ctx.actor, agreementId);
    if (!found || found.row.takenBackAt !== undefined) return false;
    await ctx.db.patch(agreementId, { takenBackAt: Date.now(), takenBackBy: ctx.actor.staffId });
    await tellChat(ctx, found.ticket, agreementId);
    return true;
  },
});

export const putBack = staffMutation({
  name: "agreements:putBack", args: { agreementId: v.id("ticketAgreements") },
  handler: async (ctx, { agreementId }) => {
    const found = await newestOf(ctx, ctx.actor, agreementId);
    if (!found || found.row.takenBackAt === undefined) return false;
    await ctx.db.patch(agreementId, { takenBackAt: undefined, takenBackBy: undefined });
    return true;
  },
});
