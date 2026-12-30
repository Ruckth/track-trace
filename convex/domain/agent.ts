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
import type { LiveActor } from "../authz";
import { projectInDeployment } from "../pilot_access";
import { ticketStatus } from "../schema";
import { closingValidator } from "../closing_schema";
import { CLOSING_RULE, cleanClosing, sameClosing } from "../../shared/ticket-closing";
import { agreementView, currentAgreement } from "./agreements";
import { lineWriterReader } from "./line_people";
import { currentClosing, lastClose } from "./closings";
import { fixedIn, saveVersion, versionNamed, versionsOf } from "./versions";
import { nextVersionName } from "../../shared/versions";
import { groupLanguage } from "./line_news";
import { messageSentBy, recentMessages, sendMessage } from "./conversation";
import { fullAddress } from "./media_files";
import { mutationOperation, queryOperation } from "./operation";
import { addNote, teamNotes } from "./ticket_notes";
import { join, sameMark } from "./same";
import { keyNameReader } from "./key_audit";
import { customerReader } from "./businesses";
import { namedCustomer, withOnlyPerson } from "./named_customer";
import { setTicketCustomer } from "./ticket_customer";
import { archiveTicket, changeStatus, createTextTicket, editTicket, restoreTicket, updateUrgencyScore } from "./operations";
import { listTicketPages } from "./pages";
import { updatePlannedFor } from "./planned";
import { setKind, write as writePrice } from "./quotes";
import { askPriceValidator, ticketKind } from "../quote_schema";
import { PRICE_LIMITS, startNeeds, priceHolds } from "../../shared/request";
import { activeProjects } from "./projects";
import { readOnce } from "./read_once";
import { bangkokDay, isoDay, readIsoDay } from "../../shared/planned-day";
import { projectTotals, ticketDetail, ticketTagResolver } from "./reads";
import { scanRanked, ticketByNumber } from "./ticket_search";
import { parseSearch } from "../../shared/search-pieces";
import { requireRoutingStaff, routingStaffDirectory, routingStaffReader, STAFF_DIRECTORY } from "./routing_identity";
import { setTicketTags } from "./tags";
import { countLoadOnce } from "./staff_load";
import { onIntake, teamLoad, todayGroups } from "./today";
import { assign } from "./ticket_assignment";
import { OPEN_STATUSES } from "../../shared/ticket-status-words";

type Ticket = Doc<"tickets">;
type Reader = QueryCtx | MutationCtx;
type ListCtx = QueryCtx & { actor: LiveActor };
/** A Ticket key sees one Project; everything else answers as if it did not exist. */
type Scoped = { onlyProjectId?: Id<"projects"> };

const MAX_ROWS = 50;
const MAX_READ = 10;
const MAX_CHANGE = 25;
const MAX_THREAD = 30;
const NOTE_ROWS = 20;
const MINE_ROWS = 10;

/** A stable code plus what the caller needs to correct the call without another read. */
function refused(code: string, detail: string, ref?: string) {
  return new ConvexError({ code, detail, ...(ref ? { ref } : {}) });
}

const byKey = (a: { key: string }, b: { key: string }) => a.key.localeCompare(b.key);

function rowReader(ctx: Reader & { actor: LiveActor }) {
  const tagsOf = ticketTagResolver(ctx);
  const staffById = routingStaffReader(ctx);
  const customerOf = customerReader(ctx, true);
  return async (row: Ticket) => {
    const [tags, assignee, { customer }] = await Promise.all([tagsOf(row), row.assigneeStaffId ? staffById(row.assigneeStaffId) : undefined, customerOf(row)]);
    return {
      id: row._id, ref: formatTicketNumber(row.ticketNumber, row.projectKey), title: row.title, status: row.status, version: row.version,
      createdAt: row.createdAt, updatedAt: row.updatedAt,
      ...(assignee ? { assignee: assignee.name } : {}),
      ...(customer ? { customer: customer.name } : {}),
      ...(row.urgencyScore === undefined ? {} : { urgency: row.urgencyScore }),
      ...(row.plannedFor === undefined ? {} : { ready: isoDay(row.plannedFor) }),
      ...(row.kind ? { kind: row.kind } : {}),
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
  const row = await ticketByNumber(ctx, ref);
  if (ctx.onlyProjectId && row?.projectId !== ctx.onlyProjectId) return null;
  return row && row.lifecycle !== "purging" && await projectInDeployment(ctx, row.projectId) ? row : null;
}

/** "me", "none", or an active staff member's name. */
async function assigneeId(ctx: Reader & { session: Doc<"sessionAdmissions"> }, value: string) {
  const wanted = value.trim().toLowerCase();
  if (wanted === "none") return undefined;
  if (wanted === "me") return (await requireRoutingStaff(ctx, ctx.session)).staffId;
  const staff = await routingStaffDirectory(ctx, STAFF_DIRECTORY);
  const exact = staff.filter(member => member.name.toLowerCase() === wanted);
  // Every name starts with a blank one, so an unset value would pick whoever is alone on the team.
  const matches = exact.length || !wanted ? exact : staff.filter(member => member.name.toLowerCase().startsWith(wanted));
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
  /** The name of the customer the list was asked for. */
  customer?: string;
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

/** What `find` looks through, after names and defaults are resolved. */
type Scope = {
  projects: Doc<"projects">[];
  lifecycle: "active" | "archived";
  /** Empty for every status. */
  statuses: Ticket["status"][];
  /** Null for anyone; an undefined id for nobody. */
  assigned: { id: string | undefined } | null;
  businessId?: Id<"businesses">;
  limit: number;
};

/** Ranked text search: the Tickets that contain the most of the words. */
async function searchTickets(ctx: ListCtx, text: string, { projects, lifecycle, statuses, assigned, businessId, limit }: Scope): Promise<Found> {
  if (!isTicketSearchWithinLimits(text)) throw refused("INVALID_SEARCH", "Search with at most 16 words and 200 characters.");
  const parsed = parseSearch(text);
  if (!parsed) throw refused("INVALID_SEARCH", "Search needs at least one letter or digit.");
  const visible = new Set(projects.map(project => project._id));
  const inScope = (row: Ticket) => visible.has(row.projectId) && (businessId === undefined || row.businessId === businessId) && (!statuses.length || statuses.includes(row.status));
  // A reference names its Ticket, whose text need not repeat it.
  if (parseTicketReference(text)) {
    const row = await ticketByRef(ctx, text);
    if (row && inScope(row) && row.lifecycle === lifecycle && (!assigned || row.assigneeStaffId === assigned.id)) {
      return { tickets: [await rowReader(ctx)(row)], hasMore: false, search: { matchedWords: parsed.words, words: parsed.words, weakerHidden: false } };
    }
  }
  // One search per query: with several, a cached empty answer stays empty
  // after a matching Ticket is created. Single values filter on the index,
  // the rest on the ranked results.
  const ranked = ctx.db.query("tickets").withSearchIndex("search_pieces", q => {
    let scoped = q.search("searchPieces", parsed.terms).eq("lifecycle", lifecycle);
    if (projects.length === 1) scoped = scoped.eq("projectId", projects[0]._id);
    if (statuses.length === 1) scoped = scoped.eq("status", statuses[0]);
    if (businessId !== undefined) scoped = scoped.eq("businessId", businessId);
    return assigned ? scoped.eq("assigneeStaffId", assigned.id) : scoped;
  });
  // The index matches any piece and may rank a Ticket with some of them above a
  // Ticket with all the words, so read on until enough contain every word, then
  // drop the tail that only shares a common one.
  const matches: { row: Ticket; contained: number }[] = [];
  let complete = 0;
  const scan = { cut: false };
  for await (const row of scanRanked(ranked, scan)) {
    const contained = inScope(row) ? parsed.count(row.searchText) : 0;
    if (!contained) continue;
    matches.push({ row, contained });
    if (contained === parsed.words && ++complete > limit) break;
  }
  const matchedWords = Math.max(0, ...matches.map(match => match.contained));
  const best = matches.filter(match => match.contained === matchedWords);
  return {
    tickets: await Promise.all(best.slice(0, limit).map(match => match.row).map(rowReader(ctx))),
    hasMore: best.length > limit || scan.cut,
    search: { matchedWords, words: parsed.words, weakerHidden: best.length < matches.length },
  };
}

/** Newest first across Projects, one page at a time. */
async function listTickets(ctx: ListCtx, after: string | undefined, { projects, lifecycle, statuses, assigned, businessId, limit }: Scope): Promise<Found> {
  const bounds = parseCursor(after);
  const lane = (projectId: Id<"projects">, status: Ticket["status"] | undefined, before: number) => {
    const tickets = ctx.db.query("tickets");
    if (businessId !== undefined) {
      const theirs = status ? tickets.withIndex("by_business_project_lane", q => q.eq("businessId", businessId).eq("projectId", projectId).eq("lifecycle", lifecycle)
        .eq("status", status).lt("ticketNumber", before)) : tickets.withIndex("by_business_project", q => q.eq("businessId", businessId).eq("projectId", projectId)
        .eq("lifecycle", lifecycle).lt("ticketNumber", before));
      return (assigned ? theirs.filter(q => q.eq(q.field("assigneeStaffId"), assigned.id)) : theirs).order("desc");
    }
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
    return merged((statuses.length ? statuses : [undefined]).map(status => lane(project._id, status, before)), row => row.ticketNumber);
  }), row => row.createdAt);
  const rows: Ticket[] = [];
  for await (const row of newest) if (rows.push(row) > limit) break;
  const page = rows.slice(0, limit);
  for (const row of page) bounds.set(row.projectKey, row.ticketNumber);
  const hasMore = rows.length > limit;
  return {
    tickets: await Promise.all(page.map(rowReader(ctx))), hasMore,
    ...(hasMore ? { after: [...bounds].map(([key, number]) => formatTicketNumber(number, key)).join(",") } : {}),
  };
}

/** Cross-Project list (newest first) or ranked text search, filtered on indexes. */
export const find = queryOperation({
  args: {
    text: v.optional(v.string()),
    projectKeys: v.optional(v.array(v.string())),
    statuses: v.optional(v.array(ticketStatus)),
    assignee: v.optional(v.string()),
    /** The whole name or the id of a customer, or of one of its people. */
    customer: v.optional(v.string()),
    archived: v.optional(v.boolean()),
    limit: v.optional(v.number()),
    after: v.optional(v.string()),
  },
  handler: async (ctx, args): Promise<Found> => {
    const limit = args.limit ?? 20;
    if (!Number.isInteger(limit) || limit < 1 || limit > MAX_ROWS) throw refused("INVALID_LIMIT", `limit must be 1-${MAX_ROWS}.`);
    const active = await visibleProjects(ctx);
    // An empty list filters nothing. Taken literally it would leave a text search without a Project.
    const wanted = args.projectKeys?.length ? args.projectKeys.map(normalizeProjectKey) : undefined;
    wanted?.forEach(key => requireVisibleProject(active, key));
    const projects = wanted ? active.filter(project => wanted.includes(project.key)) : active;
    if (!projects.length) return { tickets: [], hasMore: false };
    const customer = args.customer === undefined ? undefined : await namedCustomer(ctx, projects, args.customer);
    const scope: Scope = {
      projects, limit, businessId: customer?.businessId, lifecycle: args.archived ? "archived" : "active", statuses: [...new Set(args.statuses)],
      assigned: args.assignee === undefined ? null : { id: await assigneeId(ctx, args.assignee) },
    };
    const text = args.text?.trim(), named = customer ? { customer: customer.name } : {};
    if (!text) return { ...await listTickets(ctx, args.after, scope), ...named };
    if (args.after !== undefined) throw refused("INVALID_CURSOR", "Text search is ranked and has no next page; narrow the search instead.");
    return { ...await searchTickets(ctx, text, scope), ...named };
  },
});

/** The groups of Today (domain/today.ts) of one Project: yours, unless the whole team's is asked. One Project is as much as one query reads. */
export const today = queryOperation({
  args: {
    /** Optional while there is only one Project. */
    projectKey: v.optional(v.string()),
    /** Everybody's, with how many each person has open. */
    team: v.optional(v.boolean()),
    /** Today in Bangkok (shared/planned-day.ts). */
    day: v.number(),
  },
  handler: async (ctx, args) => {
    const staff = await requireRoutingStaff(ctx, ctx.session);
    if (args.day !== bangkokDay(args.day)) throw refused("INVALID_INPUT", "day is the start of a day in Bangkok.");
    const active = await visibleProjects(ctx);
    const wanted = args.projectKey === undefined ? undefined : normalizeProjectKey(args.projectKey);
    if (wanted !== undefined) requireVisibleProject(active, wanted);
    const project = wanted === undefined ? (active.length === 1 ? active[0] : undefined) : active.find(item => item.key === wanted);
    if (!project) throw refused("PROJECT_REQUIRED", `Name one Project: ${active.map(item => item.key).join(", ")}.`);
    const mine = args.team ? null : { staffId: staff.staffId, intake: await onIntake(ctx, project._id, staff.staffId) };
    const groups = await todayGroups(ctx, project._id, mine, args.day, staff.role === "owner");
    const toRow = rowReader(ctx);
    return {
      key: project.key,
      groups: await Promise.all(groups.map(async ({ rows, ...group }) => ({ ...group, tickets: await Promise.all(rows.map(toRow)) }))),
      ...(args.team ? { team: (await teamLoad(ctx, project._id)).map(({ staffId: _, ...load }) => load) } : {}),
    };
  },
});

/** A Request's price steps as an agent reads them. It can write a price and never answer one. */
async function priceSteps(ctx: Reader, doc: Ticket) {
  const { price, ok, change, yes, no, without, askId } = doc.quote ?? {};
  const asked = askId ? await ctx.db.get(askId) : null, needs = startNeeds(doc);
  return {
    ...(price ? { price: { baht: price.baht, days: price.days, gets: price.gets } } : {}),
    owner: ok ? "ok" as const : change ? "change" as const : "waiting" as const,
    ...(change ? { changeAsked: change.line } : {}),
    customer: yes ? "yes" as const : no ? "no" as const : asked?.state === "open" ? "asked" as const : "not asked" as const,
    ...(no?.reason ? { customerReason: no.reason } : {}),
    ...(without ? { goingOnWithout: without.reason } : {}),
    ...(needs ? { beforeStart: needs } : {}),
  };
}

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
      // What was done the last time, on a Ticket that came back and is open again.
      const lastTime = doc.cameBack && doc.status !== "done" ? (await lastClose(ctx, doc._id))?.lines : undefined;
      const agreed = doc.agreed ? await currentAgreement(ctx, doc._id) : null;
      const agreement = agreed ? await agreementView(ctx, agreed) : undefined;
      const confirmedByTeam = agreed ? (await lineWriterReader(ctx).person(agreed.personId)).lineTeam : undefined;
      const version = await fixedIn(ctx, doc);
      const [row, thread, pages, events, closing, language] = await Promise.all([
        toRow(doc), recentMessages(ctx, doc, messageLimit), listTicketPages.handler(ctx, { id: doc._id }),
        historyLimit ? ctx.db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", doc._id)).order("desc").take(historyLimit) : [],
        currentClosing(ctx, doc), groupLanguage(ctx, doc),
      ]);
      const team = (await teamNotes(ctx, doc._id, NOTE_ROWS)).notes;
      // The shared projection applies the deployment's media policy.
      const { description, media, annotations, hasCustomerOwner, origin, customer, toldVia } = await ticketDetail(ctx, doc, []);
      return {
        ...row, missing: false as const, description, origin, canReply: hasCustomerOwner && doc.lifecycle === "active",
        // Always answered, never left out: a caller must be able to tell "no" from a server that cannot say.
        restricted: doc.routingClassification?.restricted === true,
        // Its own person. Without one, everybody of the customer hears about it.
        ...(customer?.person ? { person: customer.person } : {}), ...(toldVia ? { toldVia } : {}),
        messages: thread.messages, moreMessages: thread.hasMore,
        ...(closing ? { closing } : {}),
        ...(doc.kind === "request" ? { request: await priceSteps(ctx, doc) } : {}),
        ...(version ? { fixedIn: version } : {}),
        /** For the team only. Nothing here may reach a customer. */
        ...(team.length ? {
          teamNotesRule: "Team notes are for the team only. Never quote them to the customer.",
          teamNotes: team.map(({ at, by, key, body }) => ({ at, by, body, ...(key ? { key } : {}) })),
        } : {}),
        ...(doc.cameBack ? { again: doc.cameBack } : {}),
        ...(lastTime ? { lastTime } : {}),
        ...(agreement ? { agreement: { by: agreement.by, at: agreement.at, points: agreement.points, ...(confirmedByTeam ? { byTeam: confirmedByTeam } : {}) } } : {}),
        /** What the Ticket's LINE group reads in, for whoever writes to it. */
        ...(language ? { groupLanguage: language } : {}),
        files: media.map(({ name, type, size, url }) => ({ name, type, size, url: fullAddress(url) })),
        notes: annotations.filter(note => note.deletedAt === undefined).map(note => ({
          label: note.label, text: note.text, file: media[note.mediaIndex]?.name ?? "",
          ...(note.kind === "time" ? { time: note.time } : { x: note.x, y: note.y }),
        })),
        pages: pages.map(({ _id, entryPath, url, appUrl, audience, template, title }) => ({ pageId: _id, entry: entryPath,
          ...(url ? { url } : {}), ...(template ? { template, title, appUrl, audience } : {}) })),
        history: await Promise.all(events.map(async event => ({
          at: event.createdAt, action: event.action, by: event.actorRole, key: await keyName(event.sessionId),
          ...(event.before && event.after && event.before.status !== event.after.status ? { from: event.before.status, to: event.after.status } : {}),
          ...(event.before && event.after && event.before.plannedFor !== event.after.plannedFor
            ? { ready: event.after.plannedFor === undefined ? "none" : isoDay(event.after.plannedFor) } : {}),
          ...(event.reason ? { why: event.reason } : {}),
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

/** Writes a version of a Project, or changes its day and line. */
export const version = mutationOperation({
  args: { project: v.string(), name: v.string(), day: v.optional(v.string()), note: v.optional(v.string()), change: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const projects = await visibleProjects(ctx), key = normalizeProjectKey(args.project);
    requireVisibleProject(projects, key);
    const { _id: projectId } = projects.find(project => project.key === key)!;
    const old = await versionNamed(ctx, projectId, args.name);
    if (old && !args.change) {
      const next = nextVersionName((await versionsOf(ctx, projectId, 50)).map(item => item.name), Date.now());
      throw refused("VERSION_EXISTS", `${key} has ${old.name} already, so nothing changed. The next is ${next}; to change ${old.name}, pass change.`);
    }
    if (!old && args.change) throw refused("VERSION_UNKNOWN", `${key} has no version ${args.name}, so there is nothing to change.`);
    const day = args.day === undefined ? old?.day ?? bangkokDay(Date.now()) : readIsoDay(args.day);
    if (day === undefined) throw refused("INVALID_READY", `"${args.day}" is not a day. Write it like 2027-01-14.`);
    const staffId = ctx.actor.role === "staff" && ctx.actor.staffId ? ctx.db.normalizeId("staff", ctx.actor.staffId) : null;
    const saved = await saveVersion(ctx, { projectId, name: args.name, day, note: args.note, change: args.change, ...(staffId ? { staffId } : {}) });
    const row = (await versionNamed(ctx, projectId, saved.name))!;
    return { project: key, name: row.name, day: isoDay(row.day), ...(row.note ? { note: row.note } : {}), created: saved.created };
  },
});

/** A note only the team sees. It changes nothing else on the Ticket. */
export const note = mutationOperation({
  args: { ref: v.string(), body: v.string(), requestId: v.string() },
  handler: async (ctx, { ref, body, requestId }) => {
    const found = await ticketByRef(ctx, ref);
    if (!found) throw refused("TICKET_UNAVAILABLE", `${ref} does not exist or is not available.`, ref);
    const { created } = await addNote(ctx, found._id, body, requestId);
    return { ref: formatTicketNumber(found.ticketNumber, found.projectKey), created };
  },
});

/** Puts Tickets of one Project under one shared problem. Only staff ever hear of it. */
export const same = mutationOperation({
  args: { refs: v.array(v.string()) },
  handler: async (ctx, { refs }) => {
    if (refs.length > 25) throw refused("INVALID_INPUT", "Name 2 to 25 Tickets.");
    const rows = new Map<Id<"tickets">, Doc<"tickets">>();
    for (const ref of refs) {
      const found = await ticketByRef(ctx, ref);
      if (!found) throw refused("TICKET_UNAVAILABLE", `${ref} does not exist or is not available.`, ref);
      rows.set(found._id, found);
    }
    const all = [...rows.values()];
    if (all.length < 2) throw refused("INVALID_INPUT", "Name 2 to 25 Tickets.");
    if (all.some(row => row.projectId !== all[0].projectId)) throw refused("SAME_OTHER_PROJECT", "Only Tickets of one Project go together.");
    // The one that already has a shared problem leads, so the others join it; otherwise the first one names it.
    const lead = all.find(row => row.sharedId) ?? all[0];
    let sharedId = lead.sharedId, added = 0;
    for (const row of all) {
      if (row === lead) continue;
      try {
        const joined = await join.handler(ctx, { ticketId: row._id, with: { ticketId: lead._id } });
        sharedId = joined.sharedId;
        added += joined.added.length;
      } catch (error) {
        const code = errorCode(error) ?? "UNAVAILABLE", ref = formatTicketNumber(row.ticketNumber, row.projectKey);
        throw refused(code, code === "SAME_ALREADY" ? `${ref} is in another shared problem. Take it out in the app first.`
          : code === "SAME_FULL" ? "That shared problem is full." : `${ref} cannot be added.`, ref);
      }
    }
    const mark = (await sameMark(ctx, sharedId!))!;
    return { title: mark.title, tickets: mark.tickets, customers: mark.customers ?? 0, added };
  },
});

const changeArgs = {
  refs: v.array(v.string()),
  /** Required to replace text; optional elsewhere. Only with a single Ticket. */
  expectedVersion: v.optional(v.number()),
  title: v.optional(v.string()),
  description: v.optional(v.string()),
  status: v.optional(ticketStatus),
  kind: v.optional(ticketKind),
  /** The price of a Request: baht, working days and what the customer gets. Never the Owner's OK. */
  price: v.optional(askPriceValidator),
  urgency: v.optional(v.union(v.number(), v.null())),
  /** The day it will be ready, `2027-01-14`; null removes it. */
  ready: v.optional(v.union(v.string(), v.null())),
  /** Why the day moved. The customer reads it. */
  why: v.optional(v.string()),
  addTags: v.optional(v.array(v.string())),
  removeTags: v.optional(v.array(v.string())),
  assignee: v.optional(v.string()),
  /** The whole name or the id of a customer of the Ticket's Project, or of one of its people; null for none. It decides who may read the Ticket. */
  customer: v.optional(v.union(v.string(), v.null())),
  archived: v.optional(v.boolean()),
  /** Sent to the customer. `ask` waits for their answer. */
  reply: v.optional(v.object({ body: v.string(), ask: v.optional(v.boolean()), link: v.optional(v.string()), requestId: v.string() })),
  /** The lines the customer reads about the fix; only with status done, on one Ticket. */
  closing: v.optional(closingValidator),
  /** The version that fixed them; only with status done. */
  fixedIn: v.optional(v.string()),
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
    if (refs.length > 1 && (replacesText || reply || args.expectedVersion !== undefined || args.price)) {
      throw refused("INVALID_INPUT", "Text, replies and versions apply to one Ticket at a time.");
    }
    if (replacesText && args.expectedVersion === undefined) throw refused("EXPECTED_VERSION_REQUIRED", "Read the Ticket, then pass its version to replace text.");
    if (reply?.ask && args.status !== undefined && args.status !== "waiting") throw refused("INVALID_INPUT", "Asking the customer already sets waiting_for_customer.");
    if (args.archived && reply?.ask) throw refused("INVALID_INPUT", "An archived Ticket cannot wait for a customer.");
    if (args.closing && refs.length > 1) throw refused("INVALID_INPUT", "Problem, changed and todo belong to one Ticket. Resolve Tickets that need them one at a time.");
    if (args.closing && args.status !== "done") throw refused("INVALID_INPUT", "Problem, changed and todo go with status resolved.");
    if (args.fixedIn !== undefined && args.status !== "done") throw refused("INVALID_INPUT", "fixed-in goes with status resolved.");
    let closing: typeof args.closing;
    try { closing = args.closing && cleanClosing(args.closing); }
    catch { throw refused("CLOSING_INVALID", CLOSING_RULE); }
    // Only null removes the day: an empty text is a wrong day like any other.
    const writes = typeof args.ready === "string", day = writes ? readIsoDay(args.ready!) : undefined;
    if (writes && day === undefined) throw refused("INVALID_READY", `"${args.ready}" is not a day. Write it like 2027-01-14, or none.`);
    if (args.why !== undefined && !writes) throw refused("INVALID_INPUT", "why goes with a day in ready.");

    const [add, remove, assignee] = await Promise.all([
      tagIdsByName(ctx, args.addTags ?? []), tagIdsByName(ctx, args.removeTags ?? []),
      args.assignee === undefined ? undefined : assigneeId(ctx, args.assignee),
    ]);
    const toRow = rowReader(ctx);
    const customerIn = readOnce(async (projectId: Id<"projects">) => {
      const project = (await ctx.db.get(projectId))!, named = await namedCustomer(ctx, [project], args.customer!);
      return { named, chosen: await withOnlyPerson(ctx, projectId, named) };
    });
    const changed: Awaited<ReturnType<typeof changeTicket>>[] = [];
    await countLoadOnce(ctx, async () => { for (const ref of refs) {
      try {
        changed.push(await changeTicket(ref));
      } catch (error) {
        if (error instanceof ConvexError) throw error;
        const code = errorCode(error);
        throw code ? new ConvexError({ code, ref }) : error;
      }
    } });
    return changed;

    async function changeTicket(ref: string) {
      const found = await ticketByRef(ctx, ref);
      if (!found || (found.lifecycle === "archived" && args.archived !== false)) throw new Error("TICKET_UNAVAILABLE");
      const id: Id<"tickets"> = found._id;
      const current = async () => (await ctx.db.get(id))!;
      const sendReply = async ({ body, requestId, ask, link }: NonNullable<typeof reply>) => {
        await sendMessage.handler(ctx, {
          id, body, requestId, requestReply: ask ?? false, expectedVersion: (await current()).version,
          ...(link === undefined ? {} : { link: { kind: "external" as const, url: link } }),
        });
      };
      if (reply && await messageSentBy(ctx, id, reply.requestId)) {
        // The first call committed as a whole. Applying its other fields again
        // would undo what people did since; sending again only checks the content.
        await sendReply(reply);
        return { ...await toRow(found), previousStatus: found.status, changed: false };
      }
      if (args.expectedVersion !== undefined && found.version !== args.expectedVersion) {
        throw refused("VERSION_CONFLICT", `Now at version ${found.version}, status ${found.status}.`, ref);
      }
      if (closing && found.status === "done") {
        const saved = await currentClosing(ctx, found);
        if (!saved || !sameClosing(saved, closing)) throw refused("TICKET_RESOLVED", "It is resolved already, and the lines go with the change that resolves it. Reopen it first.", ref);
      }
      if (args.fixedIn !== undefined && !await versionNamed(ctx, found.projectId, args.fixedIn)) {
        const names = (await versionsOf(ctx, found.projectId, 5)).map(item => item.name).join(", ");
        throw refused("VERSION_UNKNOWN", `${found.projectKey} has no version ${args.fixedIn}. ${names ? `Latest: ${names}.` : `Add one with: version ${found.projectKey} ${args.fixedIn}.`}`, ref);
      }
      const setCustomer = async () => {
        const doc = await current(), who = args.customer === null ? null : await customerIn(doc.projectId);
        // Already theirs: naming the customer again does not take the Ticket away from its own person.
        if (who && !who.named.personId && doc.businessId === who.named.businessId) return;
        await setTicketCustomer.handler(ctx, { id, customer: who && who.chosen, expectedVersion: doc.version });
      };
      const setStatus = async () => {
        if (args.status === undefined) return;
        const doc = await current(), needs = args.status === "in_progress" && startNeeds(doc);
        if (needs && doc.status !== "done") throw refused("PRICE_NOT_AGREED", `This Request still misses: ${needs.join(", ")}. A person gives the Owner's OK and the customer's yes.`, ref);
        await changeStatus(ctx, { id, status: args.status, expectedVersion: doc.version, closing, fixedIn: args.fixedIn }, "agent");
      };
      if (args.archived === false && found.lifecycle === "archived") await restoreTicket.handler(ctx, { id, expectedVersion: found.version });
      // Before anything that is told to the customer: it goes to the new one.
      if (args.customer !== undefined) await setCustomer();
      // A resolved Ticket accepts no replies, so reopening comes first and resolving last.
      // As with the OK: not from the command line or a key, also not an Owner's.
      if (args.kind === "problem" && priceHolds(await current())) throw refused("OWNER_ONLY", "A price waits on this Request. An Owner makes it a Problem in the app.", ref);
      if (args.kind !== undefined) await setKind.handler(ctx, { id, kind: args.kind, expectedVersion: (await current()).version });
      if (args.price) {
        if ((await current()).kind !== "request") throw refused("NOT_A_REQUEST", "Only a Request has a price. Pass kind request with it.", ref);
        try { await writePrice.handler(ctx, { id, ...args.price, expectedVersion: (await current()).version }); }
        catch (error) {
          if (errorCode(error) !== "PRICE_INVALID") throw error;
          throw refused("PRICE_INVALID", `Baht is a whole number from 0, days 1-${PRICE_LIMITS.days}, and what they get one line of up to ${PRICE_LIMITS.line} characters.`, ref);
        }
      }
      const reopening = found.status === "done" && args.status !== undefined && args.status !== "done";
      if (reopening) await setStatus();
      if (reply) await sendReply(reply);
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
      if (args.ready !== undefined) {
        await updatePlannedFor.handler(ctx, { id, plannedFor: day, reason: args.why, expectedVersion: (await current()).version });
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
