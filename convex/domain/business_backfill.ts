/**
 * Brings over the rows from before there were customers with several people: one customer for each person, set on
 * their Tickets, LINE chats and reports. The person comes last, in the transaction that finds nothing of theirs left.
 * Until then the old rule holds for all of it (`belongsTo`), so stopping halfway opens and closes nothing.
 */
import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { monthStart } from "../../shared/customer-report";
import { linkBusiness, linkMemberships, ownBusiness } from "./businesses";
import { lastClose } from "./closings";
import { recountShared } from "./same_count";

const BATCH = 40;

/** One step. False once every person has their customer. */
export async function backfillStep(ctx: MutationCtx) {
  const person = await ctx.db.query("customers").withIndex("by_business", q => q.eq("businessId", undefined)).first();
  if (!person) return false;
  const businessId = await ownBusiness(ctx, person);
  const tickets = await ctx.db.query("tickets").withIndex("by_owner_business", q => q.eq("ownerCustomerId", person._id).eq("businessId", undefined)).take(BATCH);
  const open = new Map<Doc<"projects">["_id"], number>(), month = monthStart(Date.now());
  for (const ticket of tickets) {
    // Only this month's are counted anywhere, so older ones need no reading of their history.
    const doneAt = ticket.doneAt === undefined && ticket.status === "done" && ticket.updatedAt >= month ? (await lastClose(ctx, ticket._id))?.at : undefined;
    await ctx.db.patch(ticket._id, { businessId, ...(doneAt === undefined ? {} : { doneAt }) });
    if (ticket.sharedId) await recountShared(ctx, ticket.sharedId);
    if (ticket.lifecycle === "active" && ticket.status !== "done") open.set(ticket.projectId, (open.get(ticket.projectId) ?? 0) + 1);
  }
  for (const [projectId, count] of open) {
    const link = await linkBusiness(ctx, projectId, businessId);
    await ctx.db.patch(link._id, { open: link.open + count });
  }
  if (tickets.length === BATCH) return true;
  const chats = (await ctx.db.query("lineChats").withIndex("by_owner", q => q.eq("ownerCustomerId", person._id)).take(200)).filter(chat => chat.businessId === undefined);
  for (const chat of chats) {
    await ctx.db.patch(chat._id, { businessId });
    await linkBusiness(ctx, chat.projectId, businessId);
  }
  const reports = await ctx.db.query("customerReports").withIndex("by_customer_month", q => q.eq("customerId", person._id)).take(500);
  for (const report of reports) if (report.businessId === undefined) await ctx.db.patch(report._id, { businessId });
  await linkMemberships(ctx, person._id, businessId);
  await ctx.db.patch(person._id, { businessId });
  return true;
}
