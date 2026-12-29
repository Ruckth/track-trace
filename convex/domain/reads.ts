import { isTicketSearchWithinLimits } from "../../shared/ticket-contracts";
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx, MutationCtx } from "../_generated/server";
import { customerQueueGroup, ticketStatus } from "../schema";
import { parseTicketReference } from "../../shared/ticket-numbers";
import { chatLink, lineTalkOn } from "./line_news";
import { queryOperation } from "./operation";
import { openAsksFor } from "./ask_price";
import { customerReader, replyReader } from "./businesses";
import { parseSearch } from "../../shared/search-pieces";
import { scanRanked, SEARCH_SCAN_BYTES } from "./ticket_search";
import { readOnce } from "./read_once";
import { requireRoutingStaff } from "./routing_identity";
import { type StartNeed, startNeeds, type TicketKind, declinedClose } from "../../shared/request";
import { ticketKind } from "../quote_schema";
import { legacyMediaEnabled } from "../pilot_access";
import { requireUsableProject } from "./projects";
import { stepSummary, type StepSummary } from "./step_summary";
import { canReadTicket, hasCustomer, type LiveActor } from "../authz";
import { sameMark } from "./same";
import { withAddresses } from "./media_files";

type PublicTag = Pick<Doc<"ticketTags">, "_id" | "name" | "color">;

export function ticketTagResolver(ctx: QueryCtx | MutationCtx) {
  // Share in-flight reads within this query, including IDs whose tag was deleted.
  const tagOf = readOnce(async (id: Id<"ticketTags">): Promise<PublicTag | null> => {
    const tag = await ctx.db.get(id);
    return tag && { _id: tag._id, name: tag.name, color: tag.color };
  });
  return async (row: Doc<"tickets">): Promise<PublicTag[]> => {
    const tags = await Promise.all((row.tagIds ?? []).map(tagOf));
    return tags.filter(tag => tag !== null);
  };
}

export function resolveTicketTags(ctx: QueryCtx | MutationCtx, row: Doc<"tickets">) {
  return ticketTagResolver(ctx)(row);
}

export const LIST_EXCERPT_LIMIT = 120;

export function ticketExcerpt(description: string, limit = 200) {
  if (description.length <= limit) return description;
  let end = 0;
  let count = 0;
  for (const character of description) {
    end += character.length;
    if (++count === limit) break;
  }
  return description.slice(0, end);
}

type ReadRole = "staff" | "customer";

/**
 * A Ticket without a customer that came from a LINE chat. Only for those does resolving
 * ask who else reads; every other Ticket is resolved without waiting for an answer.
 */
async function lineLinked(ctx: Pick<QueryCtx, "db">, row: Doc<"tickets">, role: ReadRole) {
  return role === "staff" && !hasCustomer(row) && row.status !== "done" && lineTalkOn() && !!await chatLink(ctx, row._id);
}

type Reader = { actor: LiveActor; session: { _id: Id<"sessionAdmissions"> } };

/** The first photo of a customer's own Ticket, or its first video when there is no photo. */
async function ticketCover({ actor, session }: Reader, row: Doc<"tickets">): Promise<{ cover?: { url: string; type: string }; photoCount?: number }> {
  if (actor.role !== "customer" || !row.media.length || !legacyMediaEnabled()) return {};
  const photos = row.media.filter(file => file.type.startsWith("image/"));
  const [{ url, type }] = await withAddresses([photos[0] ?? row.media[0]], session._id, row._id);
  return { cover: { url, type }, photoCount: photos.length };
}

/** Staff see the kind, and what a Request still misses before work may start. */
const kindFields = (row: Pick<Doc<"tickets">, "kind" | "quote">, role: ReadRole): { kind?: TicketKind; needs?: StartNeed[] } => {
  if (role !== "staff" || row.kind === undefined) return {};
  const needs = startNeeds(row);
  return { kind: row.kind, ...(needs ? { needs } : {}) };
};
/** A Ticket nobody chose a kind for counts as a problem. */
const isKind = (row: Pick<Doc<"tickets">, "kind">, kind: TicketKind | undefined) => kind === undefined || (row.kind ?? "problem") === kind;

/** What a list row needs besides the Ticket itself. One reader for a whole list, so a name is read once. */
function summaryReader(ctx: QueryCtx & Reader) {
  const { role } = ctx.actor, tagsOf = ticketTagResolver(ctx), customerOf = customerReader(ctx, true), replyOf = replyReader(ctx);
  const sameOf = readOnce((id: Id<"sharedProblems">) => sameMark(ctx, id));
  return async (row: Doc<"tickets">) => {
    const [tags, steps, linked, cover, customer, reply, same] = await Promise.all([
      tagsOf(row), stepSummary(ctx, row, role), lineLinked(ctx, row, role), ticketCover(ctx, row), customerOf(row), replyOf(row),
      // Only staff ever learn that Tickets share a problem.
      role === "staff" && row.sharedId ? sameOf(row.sharedId) : null,
    ]);
    return { ...ticketSummary({ ...row, openAsks: openAsksFor(ctx.actor, row), latestReply: undefined, ...reply }, tags, role, steps, linked), ...cover, ...customer,
      ...(same && same.tickets > 1 ? { same: { id: same.id, ...(same.customers ? { customers: same.customers } : {}), tickets: same.tickets } } : {}) };
  };
}

type Reply = Awaited<ReturnType<ReturnType<typeof replyReader>>>;
export function ticketSummary(row: Omit<Doc<"tickets">, "latestReply"> & Reply, tags: PublicTag[], role: ReadRole, steps?: StepSummary, linked?: boolean) {
  if (row.lifecycle === "purging") throw new Error("TICKET_UNAVAILABLE");
  const mediaEnabled = legacyMediaEnabled();
  return {
    _id: row._id, projectId: row.projectId, projectKey: row.projectKey,
    ticketNumber: row.ticketNumber, version: row.version, title: row.title,
    excerpt: ticketExcerpt(row.description, LIST_EXCERPT_LIMIT), status: row.status,
    ...(row.latestReply ? {
      latestReply: { ...row.latestReply, excerpt: ticketExcerpt(row.latestReply.excerpt, LIST_EXCERPT_LIMIT) },
    } : {}),
    ...(row.openAsks ? { openAsks: row.openAsks } : {}),
    ...(row.customerCheck ? { customerCheck: row.customerCheck } : {}),
    ...(row.origin === "staff" ? { openedByStaff: true } : {}),
    // Resolving asks what to tell the customer, also from a list.
    ...(role === "staff" && hasCustomer(row) ? { hasCustomerOwner: true } : {}),
    ...(linked ? { lineLinked: true as const } : {}),
    ...(role === "staff" && row.cameBack ? { cameBack: row.cameBack } : {}),
    ...(role === "staff" ? { urgencyScore: row.urgencyScore } : {}),
    ...(row.plannedFor === undefined ? {} : { plannedFor: row.plannedFor }),
    ...kindFields(row, role),
    // Closed after the customer's no, so no screen calls it fixed.
    ...(declinedClose(row) ? { declined: true as const } : {}),
    // Staff-only: a blocked purge keeps an eligible archived Ticket restorable.
    ...(role === "staff" && row.lifecycle === "archived" && row.purgeBlocked ? { purgeBlocked: true as const } : {}),
    ...(role === "staff" && steps ? { steps } : {}),
    lifecycle: row.lifecycle,
    tagIds: row.tagIds ?? [], tags,
    archivedAt: row.archivedAt, createdAt: row.createdAt, updatedAt: row.updatedAt,
    mediaCount: mediaEnabled ? row.media.length : 0,
    annotationCount: mediaEnabled ? row.annotations.filter(a => a.deletedAt === undefined).length : 0,
  };
}

/** Everything about one Ticket for the person who asks. Its files open only for them. */
export async function ticketDetail(ctx: Pick<QueryCtx, "db"> & Reader, row: Doc<"tickets">, tags: PublicTag[], steps?: StepSummary) {
  if (row.lifecycle === "purging") throw new Error("TICKET_UNAVAILABLE");
  const { role } = ctx.actor, mediaEnabled = legacyMediaEnabled();
  return {
    _id: row._id, _creationTime: row._creationTime, projectId: row.projectId, projectKey: row.projectKey,
    ticketNumber: row.ticketNumber, version: row.version, title: row.title, description: row.description,
    status: row.status, lifecycle: row.lifecycle, origin: row.origin, hasCustomerOwner: hasCustomer(row), ...await customerReader(ctx)(row),
    ...(await lineLinked(ctx, row, role) ? { lineLinked: true as const } : {}),
    ...(role === "staff" && row.sharedId ? { same: await sameMark(ctx, row.sharedId) ?? undefined } : {}),
    ...(role === "staff" && row.cameBack ? { cameBack: row.cameBack } : {}),
    ...(row.agreed ? { agreed: true as const } : {}),
    ...kindFields(row, role),
    // Closed after the customer's no, so no screen calls it fixed.
    ...(declinedClose(row) ? { declined: true as const } : {}),
    ...await replyReader(ctx)(row),
    ...(row.openAsks ? { openAsks: openAsksFor(ctx.actor, row) } : {}),
    ...(row.customerCheck ? { customerCheck: row.customerCheck } : {}),
    ...(row.filesMissed ? { filesMissed: row.filesMissed } : {}),
    ...(role === "staff" && row.urgencyScore !== undefined ? { urgencyScore: row.urgencyScore } : {}),
    ...(row.plannedFor === undefined ? {} : { plannedFor: row.plannedFor }),
    ...(role === "staff" && steps ? { steps } : {}),
    tagIds: row.tagIds ?? [], tags,
    ...(row.createdVia === undefined ? {} : { createdVia: row.createdVia }),
    ...(row.archivedAt === undefined ? {} : { archivedAt: row.archivedAt }),
    createdAt: row.createdAt, updatedAt: row.updatedAt,
    ...(mediaEnabled && row.replyMediaKeys?.length ? { replyMediaKeys: row.replyMediaKeys } : {}),
    media: mediaEnabled ? await withAddresses(row.media, ctx.session._id, row._id) : [],
    annotations: mediaEnabled ? row.annotations : [],
  };
}

/** One bounded row query for lanes, customer lists and staff CLI pages.
 * Equality scopes precede pagination. A colleague's Restricted Ticket is left out of the page that would hold it
 * (docs/identity.md), so a customer's page can be short while there is more.
 */
const pageTicketRows = queryOperation({
  args: {
    projectId: v.id("projects"),
    lifecycle: v.union(v.literal("active"), v.literal("archived")),
    status: v.optional(ticketStatus),
    customerGroup: v.optional(customerQueueGroup),
    assignmentFilter: v.optional(v.union(v.literal("mine"), v.literal("unassigned"))),
    /** Only what is for this customer. Staff choose it, and it can come from an address somebody typed. */
    customer: v.optional(v.string()),
    /** Problems or Requests only; staff. */
    kind: v.optional(ticketKind),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const project = await requireUsableProject(ctx, ctx.actor, args.projectId);
    const { numItems } = args.paginationOpts;
    if (!Number.isInteger(numItems) || numItems < 1 || numItems > 50) throw new Error("INVALID_INPUT");
    // Also bound reactive pages whose endCursor spans more than numItems.
    const opts = { ...args.paginationOpts, maximumRowsRead: 50, maximumBytesRead: 1024 * 1024 };
    if (ctx.actor.role === "customer" && args.lifecycle !== "active") {
      return { page: [], isDone: true, continueCursor: "" };
    }
    const named = args.assignmentFilter ? await requireRoutingStaff(ctx, ctx.session) : null;
    const assignee = args.assignmentFilter === "mine" ? named?.staffId : undefined;
    if (ctx.actor.role === "customer") {
      if (args.status !== undefined || args.customer !== undefined || args.kind !== undefined) throw new Error("INVALID_INPUT");
      const { actor } = ctx, { businessId, customerId } = actor;
      const { customerGroup: group } = args;
      const tickets = ctx.db.query("tickets");
      // Somebody the backfill has not reached has only their own.
      const own = businessId === undefined
        ? group ? tickets.withIndex("by_owner_project_group", q => q.eq("ownerCustomerId", customerId)
          .eq("projectId", project._id).eq("lifecycle", args.lifecycle).eq("customerQueueGroup", group))
          : tickets.withIndex("by_owner_project", q => q.eq("ownerCustomerId", customerId).eq("projectId", project._id).eq("lifecycle", args.lifecycle))
        : group ? tickets.withIndex("by_business_project_group", q => q.eq("businessId", businessId)
          .eq("projectId", project._id).eq("lifecycle", args.lifecycle).eq("customerQueueGroup", group))
          : tickets.withIndex("by_business_project", q => q.eq("businessId", businessId).eq("projectId", project._id).eq("lifecycle", args.lifecycle));
      const result = await own.order("desc").paginate(opts);
      return { ...result, page: result.page.filter(row => canReadTicket(actor, row)) };
    }
    if (args.customerGroup !== undefined) throw new Error("INVALID_INPUT");
    if (args.customer !== undefined) {
      const { status, lifecycle, assignmentFilter } = args, tickets = ctx.db.query("tickets"), customer = ctx.db.normalizeId("businesses", args.customer);
      if (!customer) return { page: [], isDone: true, continueCursor: "" };
      const theirs = status === undefined
        ? tickets.withIndex("by_business_project", q => q.eq("businessId", customer).eq("projectId", project._id).eq("lifecycle", lifecycle))
        : tickets.withIndex("by_business_project_lane", q => q.eq("businessId", customer).eq("projectId", project._id).eq("lifecycle", lifecycle).eq("status", status));
      // One customer has few Tickets, so whose they are is read from them. A page can be short while there is more.
      const found = await (assignmentFilter ? theirs.order("desc").filter(q => q.eq(q.field("assigneeStaffId"), assignee)) : theirs.order("desc")).paginate(opts);
      return { ...found, page: found.page.filter(row => isKind(row, args.kind)) };
    }
    const query = args.assignmentFilter
        ? args.status === undefined
          ? ctx.db.query("tickets").withIndex("by_project_assignee", q => q.eq("projectId", project._id)
            .eq("lifecycle", args.lifecycle).eq("assigneeStaffId", assignee))
          : ctx.db.query("tickets").withIndex("by_project_assignee_lane", q => q.eq("projectId", project._id)
            .eq("lifecycle", args.lifecycle).eq("assigneeStaffId", assignee).eq("status", args.status!))
      : args.status !== undefined
        ? ctx.db.query("tickets").withIndex("by_project_lane", q => q.eq("projectId", project._id).eq("lifecycle", args.lifecycle).eq("status", args.status!))
        : ctx.db.query("tickets").withIndex("by_project_lifecycle", q => q.eq("projectId", project._id).eq("lifecycle", args.lifecycle));
    const found = await query.order("desc").paginate(opts);
    // Left out of the page that would hold it, so a page can be short while there is more.
    return args.kind === undefined ? found : { ...found, page: found.page.filter(row => isKind(row, args.kind)) };
  },
});

export const pageTickets = {
  ...pageTicketRows,
  handler: async (ctx: Parameters<typeof pageTicketRows.handler>[0], args: Parameters<typeof pageTicketRows.handler>[1]) => {
    const result = await pageTicketRows.handler(ctx, args);
    return { ...result, page: await Promise.all(result.page.map(summaryReader(ctx))) };
  },
};

/** Staff tools need full descriptions and annotation counts in one bounded read. */
export const pageTicketDetails = {
  ...pageTicketRows,
  handler: async (ctx: Parameters<typeof pageTicketRows.handler>[0], args: Parameters<typeof pageTicketRows.handler>[1]) => {
    const result = await pageTicketRows.handler(ctx, args);
    const resolveTags = ticketTagResolver(ctx);
    return { ...result, page: await Promise.all(result.page.map(async row => await ticketDetail(ctx, row, await resolveTags(row)))) };
  },
};

/** Active Tickets per status, summed across shards. Callers settle Project access. */
export async function projectTotals(ctx: QueryCtx, projectId: Id<"projects">) {
  const rows = await ctx.db.query("ticketTotals")
    .withIndex("by_project_status_shard", q => q.eq("projectId", projectId))
    .collect();
  const totals: Record<string, number> = {};
  for (const row of rows) {
    totals[row.status] = (totals[row.status] ?? 0) + row.count;
  }
  return totals;
}

export const laneTotals = queryOperation({
  args: { projectId: v.id("projects") },
  handler: async (ctx, args) => {
    await requireUsableProject(ctx, ctx.actor, args.projectId);
    return await projectTotals(ctx, args.projectId);
  },
});

const SEARCH_LIMIT = 50;
export const OPEN_STATUSES = ["new", "acknowledged", "in_progress", "waiting"] as const;
const CUSTOMER_ACTIVE_STATUSES = ["new", "acknowledged", "in_progress"] as const;

/** The index ranks each status independently and does not expose comparable
 * scores. Interleave equal rank positions in workflow order. Read one extra
 * candidate across all four streams to detect overflow without fetching 204 rows. */
async function mergeRankedLanes(queries: AsyncIterable<Doc<"tickets">>[]) {
  const remaining = new Set(queries.map(query => query[Symbol.asyncIterator]()));
  const rows: Doc<"tickets">[] = [];
  try {
    while (remaining.size && rows.length <= SEARCH_LIMIT) {
      const batch = Array.from(remaining).slice(0, SEARCH_LIMIT + 1 - rows.length);
      const results = await Promise.all(batch.map(stream => stream.next()));
      results.forEach((result, index) => {
        if (result.done) remaining.delete(batch[index]);
        else rows.push(result.value);
      });
    }
    return rows;
  } finally {
    await Promise.all(Array.from(remaining, stream => stream.return?.()));
  }
}

/** Convex 1.45 search pagination does not enforce maximumRows/BytesRead on
 * reactive endCursor ranges. Bound search explicitly and resolve tags only
 * on the fifty results actually returned. */
export const searchTickets = queryOperation({
  args: {
    projectId: v.id("projects"),
    lifecycle: v.union(v.literal("active"), v.literal("archived")),
    status: v.optional(ticketStatus), activeOnly: v.optional(v.boolean()), search: v.string(),
    assignmentFilter: v.optional(v.union(v.literal("mine"), v.literal("unassigned"))),
    /** Only what is for this customer. Staff choose it, and it can come from an address somebody typed. */
    customer: v.optional(v.string()),
    kind: v.optional(ticketKind),
  },
  handler: async (ctx, args) => {
    const project = await requireUsableProject(ctx, ctx.actor, args.projectId), { actor } = ctx;
    if (actor.role === "customer" && (args.customer !== undefined || args.kind !== undefined)) throw new Error("INVALID_INPUT");
    if (actor.role === "customer" && args.lifecycle !== "active") return { matches: [], hasMore: false };
    const businessId = actor.role === "customer" ? actor.businessId : args.customer === undefined ? undefined : ctx.db.normalizeId("businesses", args.customer);
    if (businessId === null) return { matches: [], hasMore: false };
    const named = args.assignmentFilter ? await requireRoutingStaff(ctx, ctx.session) : null;
    const assignee = args.assignmentFilter === "mine" ? named?.staffId : undefined;
    const search = args.search.trim();
    if (!isTicketSearchWithinLimits(search)) throw new Error("INVALID_INPUT");
    if (args.activeOnly && (args.lifecycle !== "active" || args.status !== undefined)) throw new Error("INVALID_INPUT");
    const parsed = parseSearch(search);
    if (!parsed) return { matches: [], hasMore: false };
    const reference = parseTicketReference(search);
    if (reference) {
      const row = await ctx.db.query("tickets").withIndex("by_project_ticket", q =>
        q.eq("projectKey", reference.projectKey).eq("ticketNumber", reference.ticketNumber)).unique();
      const visible = row && row.projectId === project._id && row.lifecycle === args.lifecycle
        && (!args.activeOnly || row.status !== "done" && (ctx.actor.role === "staff" || row.status !== "waiting"))
        && (args.status === undefined || row.status === args.status)
        && (!args.assignmentFilter || row.assigneeStaffId === assignee)
        && (args.customer === undefined || row.businessId === businessId)
        && isKind(row, args.kind) && canReadTicket(actor, row);
      if (visible) return { matches: [await summaryReader(ctx)(row)], hasMore: false };
    }
    const rankedLane = (status?: Doc<"tickets">["status"]) => ctx.db.query("tickets").withSearchIndex("search_pieces", q => {
      const scoped = q.search("searchPieces", parsed.terms).eq("projectId", project._id).eq("lifecycle", args.lifecycle);
      // Somebody the backfill has not reached has only their own.
      const owned = businessId !== undefined ? scoped.eq("businessId", businessId) : actor.role === "customer" ? scoped.eq("ownerCustomerId", actor.customerId) : scoped;
      const assigned = args.assignmentFilter ? owned.eq("assigneeStaffId", assignee) : owned;
      return status === undefined ? assigned : assigned.eq("status", status);
    });
    const scan = { cut: false };
    const lanes = args.activeOnly ? actor.role === "customer" ? CUSTOMER_ACTIVE_STATUSES : OPEN_STATUSES : [args.status];
    // A candidate shares pieces with the query; a match holds every word.
    const weaker: { row: Doc<"tickets">; contained: number }[] = [];
    const searchLane = async function* (status?: Doc<"tickets">["status"]) {
      for await (const row of scanRanked(rankedLane(status), scan, SEARCH_SCAN_BYTES / lanes.length)) {
        // A colleague's Restricted Ticket is not even counted among the ones that match less.
        const contained = canReadTicket(actor, row) && isKind(row, args.kind) ? parsed.count(row.searchText) : 0;
        if (contained === parsed.words) yield row;
        else if (contained) weaker.push({ row, contained });
      }
    };
    let rows = await mergeRankedLanes(lanes.map(searchLane));
    // When no Ticket holds every word, the ones that hold the most are better than an empty list, as in `./ticket find`.
    if (!rows.length) {
      const most = Math.max(0, ...weaker.map(match => match.contained));
      rows = weaker.filter(match => match.contained === most).map(match => match.row);
    }
    const matches = await Promise.all(rows.slice(0, SEARCH_LIMIT).map(summaryReader(ctx)));
    return { matches, hasMore: rows.length > SEARCH_LIMIT || scan.cut };
  },
});
