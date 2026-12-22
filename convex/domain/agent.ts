/**
 * The staff tool surface behind the Ticket SDK and CLI. Each operation answers
 * one agent step in one round trip. Writes run the existing Ticket operations
 * in the caller's transaction, so access, versions, audit events and alerts are
 * exactly those of the app; this module adds no second workflow.
 */
import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { formatTicketNumber, normalizeProjectKey, parseTicketReference } from "../../shared/ticket-numbers";
import { isTicketSearchWithinLimits } from "../../shared/ticket-contracts";
import { normalizeTagName } from "../../shared/tag-rules";
import { errorCode } from "../../shared/errors";
import { projectInDeployment } from "../pilot_access";
import { ticketStatus } from "../schema";
import { recentMessages, sendMessage } from "./conversation";
import { mutationOperation, queryOperation } from "./operation";
import { keyNameReader } from "./key_audit";
import { archiveTicket, createTextTicket, editTicket, restoreTicket, updateTicketStatus, updateUrgencyScore } from "./operations";
import { listTicketPages } from "./pages";
import { activeProjects } from "./projects";
import { OPEN_STATUSES, projectTotals, ticketDetail, ticketTagResolver } from "./reads";
import { requireRoutingStaff, routingStaffById, routingStaffDirectory } from "./routing_identity";
import { setTicketTags } from "./tags";
import { assign } from "./ticket_assignment";

type Ticket = Doc<"tickets">;
type Reader = QueryCtx | MutationCtx;
/** A Ticket key sees one Project; everything else answers as if it did not exist. */
type Scoped = { onlyProjectId?: Id<"projects"> };

const MAX_ROWS = 50;
const MAX_READ = 10;
const MAX_CHANGE = 25;
/** Ranked matches examined for filters the search index cannot combine. */
const MAX_SEARCHED = 250;
const MAX_THREAD = 30;
const MINE_ROWS = 10;
const DIRECTORY_LIMIT = 200;

/** A stable code plus what the caller needs to correct the call without another read. */
function refused(code: string, detail: string, ref?: string) {
  return new ConvexError({ code, detail, ...(ref ? { ref } : {}) });
}

const byKey = (a: { key: string }, b: { key: string }) => a.key.localeCompare(b.key);

function rowReader(ctx: Reader) {
  const tagsOf = ticketTagResolver(ctx);
  const names = new Map<string, Promise<string | undefined>>();
  const nameOf = (id: string) => {
    let read = names.get(id);
    if (!read) names.set(id, read = routingStaffById(ctx, id).then(staff => staff?.name));
    return read;
  };
  return async (row: Ticket) => {
    const [tags, assignee] = await Promise.all([tagsOf(row), row.assigneeStaffId ? nameOf(row.assigneeStaffId) : undefined]);
    return {
      id: row._id, ref: formatTicketNumber(row.ticketNumber, row.projectKey), title: row.title, status: row.status, version: row.version,
      createdAt: row.createdAt, updatedAt: row.updatedAt,
      ...(assignee ? { assignee } : {}),
      ...(row.urgencyScore === undefined ? {} : { urgency: row.urgencyScore }),
      ...(tags.length ? { tags: tags.map(tag => tag.name) } : {}),
      ...(row.media.length ? { fileCount: row.media.length } : {}),
      ...(row.latestReply ? { lastReply: { role: row.latestReply.role, at: row.latestReply.at } } : {}),
      ...(row.lifecycle === "archived" ? { archived: true as const } : {}),
    };
  };
}

async function visibleProjects(ctx: Reader & Scoped) {
  const projects = (await activeProjects(ctx)).sort(byKey);
  return ctx.onlyProjectId ? projects.filter(project => project._id === ctx.onlyProjectId) : projects;
}

function requireVisibleProject(projects: { key: string }[], key: string) {
  if (projects.some(project => project.key === key)) return;
  throw refused("PROJECT_NOT_FOUND", `No active Project "${key}". Projects: ${projects.map(project => project.key).join(", ")}.`);
}

async function ticketByRef(ctx: Reader & Scoped, value: string) {
  const ref = parseTicketReference(value);
  if (!ref) throw refused("INVALID_TICKET", `"${value}" is not a Ticket reference.`);
  const row = await ctx.db.query("tickets").withIndex("by_project_ticket", q =>
    q.eq("projectKey", ref.projectKey).eq("ticketNumber", ref.ticketNumber)).unique();
  if (ctx.onlyProjectId && row?.projectId !== ctx.onlyProjectId) return null;
  return row && row.lifecycle !== "purging" && await projectInDeployment(ctx, row.projectId) ? row : null;
}

/** "me", "none", or an active staff member's name. */
async function assigneeId(ctx: Reader & { session: Doc<"sessionAdmissions"> }, value: string) {
  const wanted = value.trim().toLowerCase();
  if (wanted === "none") return undefined;
  if (wanted === "me") return (await requireRoutingStaff(ctx, ctx.session)).staffId;
  const staff = await routingStaffDirectory(ctx, DIRECTORY_LIMIT);
  const exact = staff.filter(member => member.name.toLowerCase() === wanted);
  const matches = exact.length ? exact : staff.filter(member => member.name.toLowerCase().startsWith(wanted));
  if (matches.length === 1) return matches[0].staffId;
  throw refused("ASSIGNEE_NOT_FOUND", `Use me, none, or one of: ${(matches.length ? matches : staff).map(member => member.name).join(", ")}.`);
}

export const overview = queryOperation({
  args: {},
  handler: async ctx => {
    const staff = await requireRoutingStaff(ctx, ctx.session);
    const projects = await visibleProjects(ctx);
    const toRow = rowReader(ctx);
    const mine = (await Promise.all(projects.flatMap(project => OPEN_STATUSES.map(status =>
      ctx.db.query("tickets").withIndex("by_project_assignee_lane", q => q.eq("projectId", project._id)
        .eq("lifecycle", "active").eq("assigneeStaffId", staff.staffId).eq("status", status)).order("desc").take(MINE_ROWS + 1))))).flat()
      .sort((a, b) => b.updatedAt - a.updatedAt);
    return {
      staff: { name: staff.name, role: staff.role },
      projects: await Promise.all(projects.map(async project => ({ key: project.key, name: project.name, totals: await projectTotals(ctx, project._id) }))),
      mine: await Promise.all(mine.slice(0, MINE_ROWS).map(toRow)),
      mineHasMore: mine.length > MINE_ROWS,
    };
  },
});

type Row = Awaited<ReturnType<ReturnType<typeof rowReader>>>;
type Found = {
  tickets: Row[];
  hasMore: boolean;
  /** Next page of a list; text search has none. */
  after?: string;
  /** Text search only: how well the returned Tickets match. */
  search?: { matchedWords: number; words: number; weakerHidden: boolean };
};

/** Lazily merges streams that are each sorted by `rank`, highest first, reading at most one extra row per stream. */
async function* merged(streams: AsyncIterable<Ticket>[], rank: (row: Ticket) => number): AsyncGenerator<Ticket> {
  const iterators = streams.map(stream => stream[Symbol.asyncIterator]());
  try {
    const heads = await Promise.all(iterators.map(iterator => iterator.next()));
    for (;;) {
      let top = -1;
      heads.forEach((head, index) => {
        if (!head.done && (top < 0 || rank(head.value) > rank(heads[top].value as Ticket))) top = index;
      });
      if (top < 0) return;
      yield heads[top].value as Ticket;
      heads[top] = await iterators[top].next();
    }
  } finally {
    await Promise.all(iterators.map(iterator => iterator.return?.()));
  }
}

/** Cursor: the last returned Ticket of each Project, for example `APP-0131,POS-0120`. */
function parseCursor(after: string | undefined) {
  const bounds = new Map<string, number>();
  for (const item of after ? after.split(",") : []) {
    const ref = parseTicketReference(item);
    if (!ref) throw refused("INVALID_CURSOR", "Pass the `after` value returned by the previous page unchanged.");
    bounds.set(ref.projectKey, ref.ticketNumber);
  }
  return bounds;
}

/** Cross-Project list (newest first) or ranked text search, filtered on indexes. */
export const find = queryOperation({
  args: {
    text: v.optional(v.string()),
    projectKeys: v.optional(v.array(v.string())),
    statuses: v.optional(v.array(ticketStatus)),
    assignee: v.optional(v.string()),
    archived: v.optional(v.boolean()),
    limit: v.optional(v.number()),
    after: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<Found> => {
    const limit = args.limit ?? 20;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_ROWS) throw refused("INVALID_LIMIT", `limit must be 1-${MAX_ROWS}.`);
    const active = await visibleProjects(ctx);
    // An empty list filters nothing. Taken literally it would leave the text search below without a Project.
    const wanted = args.projectKeys?.length ? args.projectKeys.map(normalizeProjectKey) : undefined;
    wanted?.forEach(key => requireVisibleProject(active, key));
    const projects = wanted ? active.filter(project => wanted.includes(project.key)) : active;
    if (!projects.length) return { tickets: [], hasMore: false };
    const lifecycle = args.archived ? "archived" as const : "active" as const;
    const statuses = args.statuses?.length ? [...new Set(args.statuses)] : [undefined];
    const assigned = args.assignee === undefined ? null : { id: await assigneeId(ctx, args.assignee) };
    const toRow = rowReader(ctx);

    const text = args.text?.trim();
    if (text) {
      if (args.after !== undefined) throw refused("INVALID_CURSOR", "Text search is ranked and has no next page; narrow the search instead.");
      if (!isTicketSearchWithinLimits(text)) throw refused("INVALID_SEARCH", "Search with at most 16 words and 200 characters.");
      if (!/[\p{L}\p{N}]/u.test(text)) throw refused("INVALID_SEARCH", "Search needs at least one letter or digit.");
      // One search per query: with several, a cached empty answer stays empty
      // after a matching Ticket is created. Single values filter on the index,
      // the rest on the ranked results.
      const [project, status] = [projects.length === 1 ? projects[0]._id : undefined, statuses.length === 1 ? statuses[0] : undefined];
      const ranked = ctx.db.query("tickets").withSearchIndex("search_text", q => {
        let scoped = q.search("searchText", text).eq("lifecycle", lifecycle);
        if (project) scoped = scoped.eq("projectId", project);
        if (status) scoped = scoped.eq("status", status);
        return assigned ? scoped.eq("assigneeStaffId", assigned.id) : scoped;
      });
      const visible = new Set(projects.map(item => item._id));
      const rows: Ticket[] = [];
      let scanned = 0;
      for await (const row of ranked) {
        if (visible.has(row.projectId) && (args.statuses?.length ? args.statuses.includes(row.status) : true)) rows.push(row);
        if (rows.length > limit || ++scanned >= MAX_SEARCHED) break;
      }
      // The index matches any word, so a precise query drags in a tail that only
      // shares a common one. Keep the Tickets that contain the most of its words.
      const words = [...new Set(text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu))];
      const contained = rows.map(row => { const source = row.searchText.toLowerCase(); return words.filter(word => source.includes(word)).length; });
      const matched = Math.max(0, ...contained);
      const best = rows.filter((_, index) => contained[index] === matched);
      return {
        tickets: await Promise.all(best.slice(0, limit).map(toRow)),
        hasMore: best.length > limit || (best.length === rows.length && scanned >= MAX_SEARCHED),
        search: { matchedWords: matched, words: words.length, weakerHidden: best.length < rows.length },
      };
    }

    const bounds = parseCursor(args.after);
    const lane = (projectId: Id<"projects">, status: Ticket["status"] | undefined, before: number) => {
      const tickets = ctx.db.query("tickets");
      if (assigned && status) return tickets.withIndex("by_project_assignee_lane", q => q.eq("projectId", projectId).eq("lifecycle", lifecycle)
        .eq("assigneeStaffId", assigned.id).eq("status", status).lt("ticketNumber", before)).order("desc");
      if (assigned) return tickets.withIndex("by_project_assignee", q => q.eq("projectId", projectId).eq("lifecycle", lifecycle)
        .eq("assigneeStaffId", assigned.id).lt("ticketNumber", before)).order("desc");
      if (status) return tickets.withIndex("by_project_lane", q => q.eq("projectId", projectId).eq("lifecycle", lifecycle)
        .eq("status", status).lt("ticketNumber", before)).order("desc");
      return tickets.withIndex("by_project_lifecycle", q => q.eq("projectId", projectId).eq("lifecycle", lifecycle)
        .lt("ticketNumber", before)).order("desc");
    };
    // The cursor is a Ticket number per Project, so a Project's lanes merge by
    // number. Creation time only interleaves Projects: it need not follow numbers.
    const newest = merged(projects.map(project => {
      const before = bounds.get(project.key) ?? Number.MAX_SAFE_INTEGER;
      return merged(statuses.map(status => lane(project._id, status, before)), row => row.ticketNumber);
    }), row => row.createdAt);
    const rows: Ticket[] = [];
    for await (const row of newest) if (rows.push(row) > limit) break;
    const page = rows.slice(0, limit);
    for (const row of page) bounds.set(row.projectKey, row.ticketNumber);
    const hasMore = rows.length > limit;
    return {
      tickets: await Promise.all(page.map(toRow)), hasMore,
      ...(hasMore ? { after: [...bounds].map(([key, number]) => formatTicketNumber(number, key)).join(",") } : {}),
    };
  },
});

function threadLimit(value: number | undefined, fallback: number) {
  const limit = value ?? fallback;
  if (!Number.isInteger(limit) || limit < 0 || limit > MAX_THREAD) throw refused("INVALID_LIMIT", `messages and history must be 0-${MAX_THREAD}.`);
  return limit;
}

/** Everything an agent needs to act on a Ticket: text, thread, files, notes and pages. */
export const read = queryOperation({
  args: { refs: v.array(v.string()), messages: v.optional(v.number()), history: v.optional(v.number()) },
  handler: async (ctx, args) => {
    if (args.refs.length < 1 || args.refs.length > MAX_READ) throw refused("INVALID_INPUT", `Read 1-${MAX_READ} Tickets at a time.`);
    const messageLimit = threadLimit(args.messages, 5);
    const historyLimit = threadLimit(args.history, 0);
    const toRow = rowReader(ctx);
    const keyName = keyNameReader(ctx);
    return await Promise.all(args.refs.map(async ref => {
      const doc = await ticketByRef(ctx, ref);
      if (!doc) return { ref, missing: true as const };
      const [row, thread, pages, events] = await Promise.all([
        toRow(doc), recentMessages(ctx, doc, messageLimit), listTicketPages.handler(ctx, { id: doc._id }),
        historyLimit ? ctx.db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", doc._id)).order("desc").take(historyLimit) : [],
      ]);
      // The shared projection applies the deployment's media policy.
      const { description, media, annotations, hasCustomerOwner, origin } = ticketDetail(doc, [], "staff");
      return {
        ...row, missing: false as const, description, origin, canReply: hasCustomerOwner && doc.lifecycle === "active",
        messages: thread.messages, moreMessages: thread.hasMore,
        files: media.map(({ name, type, size, url }) => ({ name, type, size, url })),
        notes: annotations.filter(note => note.deletedAt === undefined).map(note => ({
          label: note.label, text: note.text, file: media[note.mediaIndex]?.name ?? "",
          ...(note.kind === "time" ? { time: note.time } : { x: note.x, y: note.y }),
        })),
        pages: pages.map(page => ({ pageId: page._id, url: page.url, entry: page.entryPath })),
        history: await Promise.all(events.map(async event => ({
          at: event.createdAt, action: event.action, by: event.actorRole, key: await keyName(event.sessionId),
          ...(event.before && event.after && event.before.status !== event.after.status ? { from: event.before.status, to: event.after.status } : {}),
        }))),
      };
    }));
  },
});

/** `tickets:createTextTicket` for a Ticket key: same receipts and rules, inside the key's Project. */
export const create = mutationOperation({
  args: createTextTicket.args,
  handler: async (ctx, args) => {
    const projects = await visibleProjects(ctx);
    const projectKey = args.projectKey === undefined && projects.length === 1 ? projects[0].key : args.projectKey;
    if (projectKey !== undefined) requireVisibleProject(projects, normalizeProjectKey(projectKey));
    return await createTextTicket.handler(ctx, { ...args, projectKey });
  },
});

const changeArgs = {
  refs: v.array(v.string()),
  /** Required to replace text; optional elsewhere. Only with a single Ticket. */
  expectedVersion: v.optional(v.number()),
  title: v.optional(v.string()),
  description: v.optional(v.string()),
  status: v.optional(ticketStatus),
  urgency: v.optional(v.union(v.number(), v.null())),
  addTags: v.optional(v.array(v.string())),
  removeTags: v.optional(v.array(v.string())),
  assignee: v.optional(v.string()),
  archived: v.optional(v.boolean()),
  /** Sent to the customer. `ask` waits for their answer. */
  reply: v.optional(v.object({ body: v.string(), ask: v.optional(v.boolean()), link: v.optional(v.string()), requestId: v.string() })),
};

async function tagIdsByName(ctx: MutationCtx, names: string[]) {
  return await Promise.all(names.map(async name => {
    const { normalizedName } = normalizeTagName(name);
    const tag = await ctx.db.query("ticketTags").withIndex("by_normalized_name", q => q.eq("normalizedName", normalizedName)).unique();
    if (tag) return tag._id;
    const all = await ctx.db.query("ticketTags").withIndex("by_normalized_name").take(100);
    throw refused("TAG_NOT_FOUND", `No tag "${name}". Tags: ${all.map(item => item.name).join(", ") || "none exist"}.`);
  }));
}

/**
 * One atomic change set over one or more Tickets: every Ticket changes or none
 * does. Fields that replace text need the version the caller read; the others
 * overwrite a single value, stay in the audit trail and need no prior read.
 */
export const change = mutationOperation({
  args: changeArgs,
  handler: async (ctx, args) => {
    const { refs, reply } = args;
    const fields = Object.keys(args).filter(key => key !== "refs" && key !== "expectedVersion" && args[key as keyof typeof args] !== undefined);
    if (!fields.length) throw refused("UPDATE_REQUIRED", "Give at least one field to change.");
    if (refs.length < 1 || refs.length > MAX_CHANGE || new Set(refs).size !== refs.length) {
      throw refused("INVALID_INPUT", `Change 1-${MAX_CHANGE} different Tickets at a time.`);
    }
    const replacesText = args.title !== undefined || args.description !== undefined;
    if (refs.length > 1 && (replacesText || reply || args.expectedVersion !== undefined)) {
      throw refused("INVALID_INPUT", "Text, replies and versions apply to one Ticket at a time.");
    }
    if (replacesText && args.expectedVersion === undefined) throw refused("EXPECTED_VERSION_REQUIRED", "Read the Ticket, then pass its version to replace text.");
    if (reply?.ask && args.status !== undefined && args.status !== "waiting") throw refused("INVALID_INPUT", "Asking the customer already sets waiting_for_customer.");
    if (args.archived && reply?.ask) throw refused("INVALID_INPUT", "An archived Ticket cannot wait for a customer.");

    const [add, remove, assignee] = await Promise.all([
      tagIdsByName(ctx, args.addTags ?? []), tagIdsByName(ctx, args.removeTags ?? []),
      args.assignee === undefined ? undefined : assigneeId(ctx, args.assignee),
    ]);
    const toRow = rowReader(ctx);
    const changed = [];
    for (const ref of refs) {
      try {
        changed.push(await changeTicket(ref));
      } catch (error) {
        if (error instanceof ConvexError) throw error;
        const code = errorCode(error);
        throw code ? new ConvexError({ code, ref }) : error;
      }
    }
    return changed;

    async function changeTicket(ref: string) {
      const found = await ticketByRef(ctx, ref);
      if (!found || (found.lifecycle === "archived" && args.archived !== false)) throw new Error("TICKET_UNAVAILABLE");
      if (args.expectedVersion !== undefined && found.version !== args.expectedVersion) {
        throw refused("VERSION_CONFLICT", `Now at version ${found.version}, status ${found.status}.`, ref);
      }
      const id: Id<"tickets"> = found._id;
      const current = async () => (await ctx.db.get(id))!;
      const setStatus = async () => {
        if (args.status !== undefined) await updateTicketStatus.handler(ctx, { id, status: args.status, expectedVersion: (await current()).version });
      };
      if (args.archived === false && found.lifecycle === "archived") await restoreTicket.handler(ctx, { id, expectedVersion: found.version });
      // A resolved Ticket accepts no replies, so reopening comes first and resolving last.
      const reopening = found.status === "done" && args.status !== undefined && args.status !== "done";
      if (reopening) await setStatus();
      if (reply) {
        await sendMessage.handler(ctx, {
          id, body: reply.body, requestId: reply.requestId, requestReply: reply.ask ?? false, expectedVersion: (await current()).version,
          ...(reply.link === undefined ? {} : { link: { kind: "external" as const, url: reply.link } }),
        });
      }
      if (replacesText) {
        const doc = await current();
        await editTicket.handler(ctx, { id, title: args.title ?? doc.title, description: args.description ?? doc.description, expectedVersion: doc.version });
      }
      if (add.length || remove.length) {
        const doc = await current();
        const tagIds = [...new Set([...(doc.tagIds ?? []), ...add])].filter(tag => !remove.includes(tag));
        await setTicketTags.handler(ctx, { id, tagIds, expectedVersion: doc.version });
      }
      if (args.urgency !== undefined) {
        await updateUrgencyScore.handler(ctx, { id, urgencyScore: args.urgency ?? undefined, expectedVersion: (await current()).version });
      }
      if (args.assignee !== undefined) {
        const doc = await current();
        if (doc.assigneeStaffId !== assignee) {
          await assign.handler(ctx, { ticketId: id, expectedVersion: doc.version, area: doc.assignment?.area, assignee, held: doc.assignment?.held ?? false });
        }
      }
      if (!reopening) await setStatus();
      if (args.archived) await archiveTicket.handler(ctx, { id, expectedVersion: (await current()).version });
      const after = await current();
      return { ...await toRow(after), previousStatus: found.status, changed: after.version !== found.version || reply !== undefined };
    }
  },
});
