/** What a LINE chat confirmed it agreed about an issue. The newest row counts; see docs/line-bots.md. */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { agreedPoints } from "../../shared/agreement";

type Reader = Pick<QueryCtx, "db">;

export const agreementsOf = (ctx: Reader, ticketId: Id<"tickets">) =>
  ctx.db.query("ticketAgreements").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).order("desc");

/** What holds now: the newest one, unless staff took it back. An older one does not return then. */
export async function currentAgreement(ctx: Reader, ticketId: Id<"tickets">) {
  const newest = await agreementsOf(ctx, ticketId).first();
  return newest && newest.takenBackAt === undefined ? newest : null;
}

export async function recordAgreement(ctx: MutationCtx, ticket: Doc<"tickets">, input: {
  chatId: Id<"lineChats">; points: string[]; personId: Id<"linePeople">; askedAt: number;
}) {
  const before = await currentAgreement(ctx, ticket._id);
  const id = await ctx.db.insert("ticketAgreements", { ...input, ticketId: ticket._id, createdAt: Date.now() });
  if (before) await ctx.db.patch(before._id, { replacedBy: id });
  if (!ticket.agreed) await ctx.db.patch(ticket._id, { agreed: true });
}

/** `by`: the LINE name of who confirmed, empty while it is unknown. */
export async function agreementView(ctx: Reader, row: Doc<"ticketAgreements">) {
  return {
    _id: row._id, _creationTime: row._creationTime, at: row.createdAt, points: agreedPoints(row.points, (await ctx.db.get(row.ticketId))?.projectKey),
    by: (await ctx.db.get(row.personId))?.name ?? "", replaced: row.replacedBy !== undefined,
    ...(row.takenBackAt === undefined ? {} : { takenBackAt: row.takenBackAt }),
  };
}
