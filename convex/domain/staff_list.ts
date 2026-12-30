/**
 * The staff Queue, Board and Table: all Tickets of a Project, sorted and filtered here and read a page at a
 * time. An index gives the order and the narrowest filter; the other filters are read off each row, and a
 * row that is thrown away was still read, so a page reads a bounded number and may hold fewer than asked.
 */
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { ticketStatus } from "../schema";
import { readCondition } from "../../shared/ticket-queue";
import { listFilterArgs, personFilter, rowFilter } from "./list_filter";
import { queryOperation } from "./operation";
import { requireUsableProject } from "./projects";
import { summaryReader } from "./reads";
import { requireRoutingStaff, routingStaffDirectory } from "./routing_identity";

/** How many rows one filtered page looks through, so that one match far down is found in few pages. */
export const FILTER_ROWS = 500;
const FILTER_MATCHES = 200;
const PAGE_BYTES = 4 * 1024 * 1024;
export const STAFF_DIRECTORY = 200;

type Ticket = Doc<"tickets">;

export const pageStaffTickets = queryOperation({
  args: {
    projectId: v.id("projects"),
    lifecycle: v.union(v.literal("active"), v.literal("archived")),
    status: v.optional(ticketStatus),
    /** Every status but resolved. */
    open: v.optional(v.boolean()),
    customer: v.optional(v.string()),
    ...listFilterArgs,
    sort: v.union(v.literal("queue"), v.literal("number"), v.literal("updated")),
    /** The other way round: least urgent, or oldest, first. */
    reverse: v.optional(v.boolean()),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const project = await requireUsableProject(ctx, ctx.actor, args.projectId), projectId = project._id;
    const { numItems } = args.paginationOpts, { lifecycle, status, sort } = args;
    if (!Number.isInteger(numItems) || numItems < 1 || numItems > 50) throw new Error("INVALID_INPUT");
    const empty = { page: [], isDone: true, continueCursor: "" };
    const customer = args.customer === undefined ? undefined : ctx.db.normalizeId("businesses", args.customer);
    if (customer === null) return empty;
    const assigned = await personFilter(ctx, args.person);
    const rules = args.rules === undefined ? undefined : readCondition(args.rules);
    const tickets = () => ctx.db.query("tickets");
    // What the chosen index already settled, so only the rest is asked of each row.
    let byStatus = false, byPerson = false, byCustomer = false;
    const open = args.open === true && status === undefined;
    const query = (() => {
      if (sort === "updated") return tickets().withIndex("by_project_updated", q => q.eq("projectId", projectId).eq("lifecycle", lifecycle));
      if (sort === "queue") {
        // Resolved Tickets are below zero and open ones above, so a status or "open" also narrows the range.
        const range = <Q extends { gt(field: "queueKey", value: number): unknown; lt(field: "queueKey", value: number): unknown }>(q: Q) =>
          (open || status !== undefined && status !== "done" ? q.gt("queueKey", 0) : status === "done" ? q.lt("queueKey", 0) : q) as Q;
        if (customer) {
          byCustomer = true;
          return tickets().withIndex("by_business_queue", q => range(q.eq("businessId", customer).eq("projectId", projectId).eq("lifecycle", lifecycle)));
        }
        if (assigned) {
          byPerson = true;
          return tickets().withIndex("by_project_assignee_queue", q => range(q.eq("projectId", projectId).eq("lifecycle", lifecycle).eq("assigneeStaffId", assigned.id)));
        }
        if (status !== undefined) {
          byStatus = true;
          return tickets().withIndex("by_project_status_queue", q => q.eq("projectId", projectId).eq("lifecycle", lifecycle).eq("status", status));
        }
        return tickets().withIndex("by_project_queue", q => range(q.eq("projectId", projectId).eq("lifecycle", lifecycle)));
      }
      if (customer) {
        byCustomer = true;
        if (status === undefined) return tickets().withIndex("by_business_project", q => q.eq("businessId", customer).eq("projectId", projectId).eq("lifecycle", lifecycle));
        byStatus = true;
        return tickets().withIndex("by_business_project_lane", q => q.eq("businessId", customer).eq("projectId", projectId).eq("lifecycle", lifecycle).eq("status", status));
      }
      if (assigned) {
        byPerson = true;
        if (status === undefined) return tickets().withIndex("by_project_assignee", q => q.eq("projectId", projectId).eq("lifecycle", lifecycle).eq("assigneeStaffId", assigned.id));
        byStatus = true;
        return tickets().withIndex("by_project_assignee_lane", q => q.eq("projectId", projectId).eq("lifecycle", lifecycle).eq("assigneeStaffId", assigned.id).eq("status", status));
      }
      if (status !== undefined) {
        byStatus = true;
        return tickets().withIndex("by_project_lane", q => q.eq("projectId", projectId).eq("lifecycle", lifecycle).eq("status", status));
      }
      return tickets().withIndex("by_project_lifecycle", q => q.eq("projectId", projectId).eq("lifecycle", lifecycle));
    })();
    const also = rowFilter(byPerson ? null : assigned, rules);
    const fits = (row: Ticket) => (byStatus || (status === undefined ? !open || row.status !== "done" : row.status === status))
      && (byCustomer || customer === undefined || row.businessId === customer) && also(row);
    const filtered = rules !== undefined || !byStatus && (status !== undefined || open && sort !== "queue")
      || !byPerson && assigned !== null || !byCustomer && customer !== undefined;
    const result = await query.order(args.reverse ? "asc" : "desc").paginate({
      ...args.paginationOpts, numItems: filtered ? FILTER_MATCHES : numItems,
      maximumRowsRead: filtered ? FILTER_ROWS : 100, maximumBytesRead: PAGE_BYTES,
    });
    const toRow = summaryReader(ctx);
    return { ...result, page: await Promise.all(result.page.filter(fits).map(toRow)) };
  },
});

/** How many are counted as having arrived; more than this is just as much news. */
const ARRIVALS = 50;
/**
 * The new Tickets made after the Ticket numbered `after`. A queue shows only its top, so a Ticket that waits its turn
 * further down is learned about here. Without `after` it answers the highest number so far.
 */
export const arrivals = queryOperation({
  args: { projectId: v.id("projects"), after: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const project = await requireUsableProject(ctx, ctx.actor, args.projectId), after = args.after;
    const newest = await ctx.db.query("tickets").withIndex("by_project_number", q => q.eq("projectId", project._id)).order("desc").first();
    const made = after === undefined ? [] : await ctx.db.query("tickets").withIndex("by_project_number", q => q.eq("projectId", project._id).gt("ticketNumber", after)).take(ARRIVALS);
    const waiting = made.filter(row => row.status === "new" && row.lifecycle === "active");
    return { newest: newest?.ticketNumber ?? 0, count: waiting.length, urgency: waiting.reduce((most, row) => Math.max(most, row.urgencyScore ?? 0), 0) || undefined };
  },
});

/** Whom a filter or several ticked Tickets can name. */
export const staffNames = queryOperation({
  args: {},
  handler: async ctx => {
    const me = await requireRoutingStaff(ctx, ctx.session);
    return (await routingStaffDirectory(ctx, STAFF_DIRECTORY)).map(({ staffId, name }) => ({ staffId, name, ...(staffId === me.staffId ? { me: true as const } : {}) }));
  },
});

