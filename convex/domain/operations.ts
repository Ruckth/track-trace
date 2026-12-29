import { ARCHIVE_RETENTION_MS, patchMediaJob } from "./media_jobs";
import { fullAddress } from "./media_files";
import { keyNameReader } from "./key_audit";
import { lineWriterReader, type LineWriter } from "./line_people";
import { queryOperation, mutationOperation, type MutationAccess } from "./operation";
import { closingValidator } from "../closing_schema";
import { currentClosing } from "./closings";
import { fixedIn, requireVersion } from "./versions";
import { cleanClosing, sameClosing, type ClosingAuthor } from "../../shared/ticket-closing";
import { ticketDetail, resolveTicketTags } from "./reads";
import { v, type ObjectType } from "convex/values";
import { paginationOptsValidator } from "convex/server";
import { annotationCreateInputValidator, ticketStatus, storedMediaValidator } from "../schema";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import {
  actorFields,
  assertCanWriteTicket,
  assertCustomerActor,
  canReadTicket,
  newTicketOwnership,
  type LiveActor,
} from "../authz";
import {
  createAnnotationRecord,
  restoreAnnotationRecord,
  softDeleteAnnotationRecord,
  updateAnnotationRecord,
} from "../annotation_state";
import { classificationInput } from "../routing_schema";
import { ticketKind } from "../quote_schema";
import { validateTicketClassification } from "./routing_policy";
import { requireCurrentVersion, validateTicketText, validateUrgencyScore } from "../../shared/ticket-state";
import { hashTicketRequest, normalizeRequestId } from "../ticket_requests";
import { ticketRequestFingerprintInput, ticketMediaRequestFingerprintInput } from "../../shared/ticket-contracts";
import { commitTicketRequest, replayTicketRequest, type RequestScope } from "./requests";
import { normalizeProjectKey } from "../../shared/ticket-numbers";
import { findUsableProject, isMember, requireUsableProject, resolveStaffProject } from "./projects";
import { businessNames, chosenCustomer, customerChoice, personNames } from "./businesses";
import { namedCustomer, withOnlyPerson } from "./named_customer";
import { toldVia } from "../business_schema";
import { stepSummary } from "./step_summary";
import { legacyMediaEnabled, projectInDeployment, requireLegacyMedia } from "../pilot_access";
import { validateFiles } from "../../shared/media-policy";
import { acceptMedia, attachIntentAssets, requireAttachedMedia, requireOwnedUploadIntent } from "./media";
import { wasDrafted } from "./line_draft";
import {
  applyTicketChange,
  createTicketRecord,
  recordAnnotationEvent,
} from "./tickets";

/**
 * Loads a ticket the actor may read, or null. Denied and non-existent tickets are
 * indistinguishable, so the portal cannot be used to probe for ticket ids.
 */
export async function readableTicket(
  ctx: QueryCtx | MutationCtx,
  actor: LiveActor,
  id: Id<"tickets">,
) {
  const doc = await ctx.db.get(id);
  if (!doc || doc.lifecycle === "purging" || !canReadTicket(actor, doc)) return null;
  if (!await projectInDeployment(ctx, doc.projectId)) return null;
  if (actor.role === "customer") {
    if (doc.lifecycle !== "active") return null;
    const project = await ctx.db.get(doc.projectId);
    if (!project || project.archivedAt !== undefined || !await isMember(ctx, doc.projectId, actor)) return null;
  }
  return doc;
}

/**
 * Normalizes untrusted Ticket id strings (such as URL `?ticket=` params) before
 * loading. Malformed, cross-table, missing, purging and unauthorized inputs all
 * return null so reads never crash or leak whether a Ticket id exists.
 */
async function readableTicketInput(
  ctx: QueryCtx,
  actor: LiveActor,
  id: string,
) {
  const ticketId = ctx.db.normalizeId("tickets", id);
  if (!ticketId) return null;
  return readableTicket(ctx, actor, ticketId);
}

function historyRole(event: { actorRole?: string }, role: LiveActor["role"]): { actorRole?: "staff" | "customer" } {
  return role === "staff" && (event.actorRole === "staff" || event.actorRole === "customer")
    ? { actorRole: event.actorRole } : {};
}

function publicAnnotationEvent(event: Doc<"annotationEvents">, role: LiveActor["role"]) {
  return {
    _id: event._id,
    _creationTime: event._creationTime,
    ticketId: event.ticketId,
    annotationId: event.annotationId,
    ticketEventId: event.ticketEventId,
    ...historyRole(event, role),
    action: event.action,
    before: event.before,
    after: event.after,
    createdAt: event.createdAt,
  };
}

function publicTicketEvent(event: Doc<"ticketEvents">, mediaEnabled: boolean, role: LiveActor["role"]) {
  const textChanged = event.action === "edited" || event.action === "edit_undone";
  const state = (value: Doc<"ticketEvents">["before"]) => {
    if (!value) return value;
    const { description, ...rest } = value;
    // Only a text change shows the description, which can be long.
    const shown = textChanged ? value : rest;
    const { urgencyScore: _internalUrgency, businessId: _business, ownerCustomerId: _person, kind: _kind, quote: _quote, ...customerSafe } = shown;
    const base = role === "staff" ? shown : customerSafe;
    return mediaEnabled ? base : { ...base, mediaCount: 0, annotationCount: 0 };
  };
  return {
    _id: event._id,
    _creationTime: event._creationTime,
    ticketId: event.ticketId,
    action: event.action,
    ...historyRole(event, role),
    before: state(event.before),
    after: state(event.after),
    ...(event.reason === undefined ? {} : { reason: event.reason }),
    sourceEventId: event.sourceEventId,
    createdAt: event.createdAt,
  };
}

/** Changes only staff read about. Which customers a Ticket had is nobody else's business. */
const STAFF_ONLY = ["urgency_changed", "urgency_undone", "customer_changed", "customer_undone", "kind_changed", "kind_undone", "quote_changed", "quote_undone"] as const;

/** Staff also see which Ticket key a change came through, and the names of the customers it had. */
async function publicTicketEvents(ctx: QueryCtx, events: Doc<"ticketEvents">[], mediaEnabled: boolean, role: LiveActor["role"]) {
  const keyName = keyNameReader(ctx), lineWriter = lineWriterReader(ctx), business = businessNames(ctx), person = personNames(ctx);
  const customer = async (state: Doc<"ticketEvents">["before"]) =>
    [await business(state?.businessId), await person(state?.ownerCustomerId)].filter(Boolean).join(" · ") || null;
  return await Promise.all(events.map(async event => {
    const line: Partial<LineWriter> = (role === "staff" ? await lineWriter(event.sessionId) : undefined) ?? {};
    return {
      ...publicTicketEvent(event, mediaEnabled, role),
      ...(role === "staff" ? { keyName: await keyName(event.sessionId), ...line } : {}),
      ...(role === "staff" && (event.action === "customer_changed" || event.action === "customer_undone")
        ? { customers: { before: await customer(event.before), after: await customer(event.after) } } : {}),
    };
  }));
}

/** Loads an active ticket the actor is allowed to change. */
export async function requireWritableTicket(
  ctx: MutationCtx,
  actor: LiveActor,
  id: Id<"tickets">,
) {
  const doc = await readableTicket(ctx, actor, id);
  if (!doc || doc.lifecycle !== "active") throw new Error("TICKET_UNAVAILABLE");
  assertCanWriteTicket(actor, doc);
  return doc;
}

export const getTicket = queryOperation({
  args: {
    id: v.string(),
  },
  handler: async (ctx, args) => {
    const { actor } = ctx;
    const row = await readableTicketInput(ctx, actor, args.id);
    return row ? await ticketDetail(ctx, row, await resolveTicketTags(ctx, row), await stepSummary(ctx, row, actor.role)) : null;
  },
});

/** Normalize a browser deep link before resolving it within the current Project. */
export const getWorkspaceTicket = queryOperation({
  args: { projectId: v.id("projects"), ticket: v.string() },
  handler: async (ctx, args) => {
    const row = await readableTicketInput(ctx, ctx.actor, args.ticket);
    if (!row || row.projectId !== args.projectId) return null;
    const project = await ctx.db.get(row.projectId);
    if (!project || project.archivedAt !== undefined) return null;
    return await ticketDetail(ctx, row, await resolveTicketTags(ctx, row), await stepSummary(ctx, row, ctx.actor.role));
  },
});

/** Ticket-reference lookup (`POS-0012`) for authenticated staff tools such as the Ticket CLI. */
export const getTicketByTicketNumber = queryOperation({
  args: {
    projectKey: v.string(),
    ticketNumber: v.number(),
    includeDeleted: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    const projectKey = normalizeProjectKey(args.projectKey);
    const doc = await ctx.db
      .query("tickets")
      .withIndex("by_project_ticket", (q) => q.eq("projectKey", projectKey).eq("ticketNumber", args.ticketNumber))
      .unique();
    if (!doc || doc.lifecycle === "purging" || (!args.includeDeleted && doc.lifecycle !== "active")
      || !await projectInDeployment(ctx, doc.projectId)) return null;
    const detail = await ticketDetail(ctx, doc, await resolveTicketTags(ctx, doc));
    // The CLI is not on the app's own host.
    return { ...detail, media: detail.media.map(file => ({ ...file, url: fullAddress(file.url) })) };
  },
});

export const listAnnotationActivity = queryOperation({
  args: {
    id: v.string(),
  },
  handler: async (ctx, args) => {
    const { actor } = ctx;
    const ticket = await readableTicketInput(ctx, actor, args.id);
    if (!ticket) return [];
    if (!legacyMediaEnabled()) return [];
    const events = await ctx.db
      .query("annotationEvents")
      .withIndex("by_ticket", (q) => q.eq("ticketId", ticket._id))
      .order("desc")
      .take(30);
    return events.map(event => publicAnnotationEvent(event, actor.role));
  },
});

export const listTicketActivity = queryOperation({
  args: { id: v.string() },
  handler: async (ctx, args) => {
    const { actor } = ctx;
    const ticket = await readableTicketInput(ctx, actor, args.id);
    if (!ticket) return [];
    const visibleLimit = 30;
    // Read a bounded, wider window for customers so staff-only changes do not crowd out public history.
    const events = await ctx.db
      .query("ticketEvents")
      .withIndex("by_ticket", (q) => q.eq("ticketId", ticket._id))
      .order("desc")
      .take(actor.role === "staff" ? visibleLimit : 120);
    const mediaEnabled = legacyMediaEnabled();
    return await publicTicketEvents(ctx, events
      .filter(event => (mediaEnabled || (event.action !== "media_attached" && event.action !== "annotation_changed"))
        && (actor.role === "staff" || !(STAFF_ONLY as readonly string[]).includes(event.action)))
      .slice(0, visibleLimit), mediaEnabled, actor.role);
  },
});

const historyPageArgs = { id: v.string(), paginationOpts: paginationOptsValidator };
const emptyHistoryPage = { page: [], isDone: true, continueCursor: "" };
function historyPageOptions(opts: typeof paginationOptsValidator.type) {
  if (!Number.isInteger(opts.numItems) || opts.numItems < 1 || opts.numItems > 30) throw new Error("INVALID_INPUT");
  return { ...opts, maximumRowsRead: 128, maximumBytesRead: 4 * 1024 * 1024 };
}

export const pageTicketActivity = queryOperation({
  args: historyPageArgs,
  handler: async (ctx, args) => {
    const ticket = await readableTicketInput(ctx, ctx.actor, args.id);
    if (!ticket) return emptyHistoryPage;
    const { role } = ctx.actor;
    const mediaEnabled = legacyMediaEnabled();
    const result = await ctx.db.query("ticketEvents")
      .withIndex("by_ticket", q => q.eq("ticketId", ticket._id)).order("desc")
      .filter(q => q.and(
        mediaEnabled ? true : q.and(q.neq(q.field("action"), "media_attached"), q.neq(q.field("action"), "annotation_changed")),
        role === "staff" ? true : q.and(...STAFF_ONLY.map(action => q.neq(q.field("action"), action))),
      ))
      .paginate(historyPageOptions(args.paginationOpts));
    return { ...result, page: await publicTicketEvents(ctx, result.page, mediaEnabled, role) };
  },
});

export const pageAnnotationActivity = queryOperation({
  args: historyPageArgs,
  handler: async (ctx, args) => {
    const ticket = await readableTicketInput(ctx, ctx.actor, args.id);
    if (!ticket || !legacyMediaEnabled()) return emptyHistoryPage;
    const result = await ctx.db.query("annotationEvents")
      .withIndex("by_ticket", q => q.eq("ticketId", ticket._id)).order("desc")
      .paginate(historyPageOptions(args.paginationOpts));
    return { ...result, page: result.page.map(event => publicAnnotationEvent(event, ctx.actor.role)) };
  },
});

const forCustomer = { customer: v.optional(customerChoice), toldVia: v.optional(toldVia) };

/** `customer` is a name or an id when it was typed on the command line. */
async function ownershipOf(ctx: MutationAccess, project: Doc<"projects">, { customer, toldVia }: { customer?: ObjectType<typeof forCustomer>["customer"] | string; toldVia?: ObjectType<typeof forCustomer>["toldVia"] }) {
  if (ctx.actor.role !== "staff") {
    if (customer !== undefined || toldVia !== undefined) throw new Error("STAFF_ONLY");
    return newTicketOwnership<Id<"customers">>(ctx.actor);
  }
  if (customer === undefined) return { origin: "staff" as const };
  const choice = typeof customer === "string" ? await withOnlyPerson(ctx, project._id, await namedCustomer(ctx, [project], customer)) : customer;
  return { origin: "staff" as const, ...await chosenCustomer(ctx, project._id, choice) };
}

export const createTicket = mutationOperation({
  args: {
    projectId: v.id("projects"),
    title: v.string(),
    description: v.string(),
    media: v.array(storedMediaValidator),
    annotations: v.optional(v.array(annotationCreateInputValidator)),
    routingClassification: v.optional(classificationInput),
    /** Who it is for and how they told us. Only staff say so; a customer's own issue is theirs. */
    ...forCustomer,
    /** "Something is wrong" or "I'd like something new". */
    kind: v.optional(ticketKind),
    requestId: v.string(),
    uploadIntentId: v.optional(v.id("uploadIntents")),
    uploadIntentSecret: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { session, actor } = ctx;
    if (args.media.length || args.annotations?.length || args.uploadIntentId !== undefined || args.uploadIntentSecret !== undefined) {
      requireLegacyMedia();
      if (args.uploadIntentId === undefined || args.uploadIntentSecret === undefined) throw new Error("UPLOAD_INTENT_INVALID");
    }
    const project = await requireUsableProject(ctx, actor, args.projectId);
    const request: RequestScope = {
      operation: "ticket.create", requestId: normalizeRequestId(args.requestId), actor, projectId: args.projectId,
      ...await hashTicketRequest(ticketRequestFingerprintInput({ ...args, actor, mediaKeys: args.media.map(item => item.key) })),
    };
    const replay = await replayTicketRequest(ctx, request);
    const { title, description } = replay ? args : validateTicketText(args.title, args.description);
    const intent = args.uploadIntentId !== undefined && args.uploadIntentSecret !== undefined
      ? requireOwnedUploadIntent(await ctx.db.get(args.uploadIntentId), actor, args.uploadIntentSecret)
      : null;
    if (replay) {
      if (intent) await requireAttachedMedia(ctx, intent._id, args.media, replay.ticket._id);
      return replay.ticket._id;
    }
    const routingClassification = args.routingClassification && {
      ...await validateTicketClassification(ctx, project._id, args.routingClassification),
      reviewed: false,
    };
    const media = intent ? await acceptMedia(ctx, intent, args.media) : [];

    const now = Date.now();
    const annotations = (args.annotations ?? []).map((annotation, index) =>
      createAnnotationRecord(media, annotation, index + 1, crypto.randomUUID(), now)
    );
    const created = await createTicketRecord(ctx, {
      project,
      title,
      description,
      media,
      annotations,
      routingClassification,
      kind: args.kind,
      // Ownership is derived from the session. Only staff can say who else it is for.
      ownership: await ownershipOf(ctx, project, args),
      toldVia: args.toldVia,
      author: { sessionId: session._id, ...actorFields(actor) },
      now,
    });
    if (intent) await attachIntentAssets(ctx, intent, created._id);
    await commitTicketRequest(ctx, request, { ticketId: created._id, version: created.version });
    return created._id;
  },
});

/**
 * Authenticated text-only creation for the Ticket CLI. It shares staff sessions,
 * validation, ownership, ticket allocation, audit events and request id rules
 * with the rest of the Ticket domain. `projectKey` may be omitted only while a
 * single Project exists.
 */
export const createTextTicket = mutationOperation({
  args: {
    projectKey: v.optional(v.string()),
    title: v.string(),
    description: v.string(),
    toldVia: forCustomer.toldVia,
    customer: v.optional(v.union(customerChoice, v.string())),
    requestId: v.string(),
  },
  handler: async (ctx, args) => {
    const { session, actor } = ctx;
    const requestId = normalizeRequestId(args.requestId);
    const { title, description } = validateTicketText(args.title, args.description);
    const selected = await resolveStaffProject(ctx, args.projectKey);
    const project = await requireUsableProject(ctx, actor, selected._id);
    const request: RequestScope = {
      operation: "ticket.create", requestId, actor, projectId: selected._id,
      ...await hashTicketRequest(ticketRequestFingerprintInput({ ...args, actor, projectId: selected._id })),
    };
    const replay = await replayTicketRequest(ctx, request);
    if (replay) return { ticket: await ticketDetail(ctx, replay.ticket, await resolveTicketTags(ctx, replay.ticket)), created: false, requestId };

    const created = await createTicketRecord(ctx, {
      project,
      title,
      description,
      media: [],
      ownership: await ownershipOf(ctx, project, args),
      toldVia: args.toldVia,
      author: { sessionId: session._id, ...actorFields(actor), ...(actor.role === "staff" ? { createdVia: "codex" as const } : {}) },
      now: Date.now(),
    });
    await commitTicketRequest(ctx, request, { ticketId: created._id, version: created.version });
    return { ticket: await ticketDetail(ctx, created, []), created: true, requestId };
  },
});

export const attachTicketMedia = mutationOperation({
  args: {
    id: v.id("tickets"),
    media: v.array(storedMediaValidator),
    uploadIntentId: v.id("uploadIntents"),
    uploadIntentSecret: v.string(),
    expectedVersion: v.number(),
    requestId: v.string(),
  },
  handler: async (ctx, args) => {
    requireLegacyMedia();
    const { session, actor } = ctx;
    const visible = await readableTicket(ctx, actor, args.id);
    if (!visible) throw new Error("TICKET_UNAVAILABLE");
    const request: RequestScope = {
      operation: "ticket.attach_media", requestId: normalizeRequestId(args.requestId), actor, projectId: visible.projectId,
      ...await hashTicketRequest(ticketMediaRequestFingerprintInput({ actor, projectId: visible.projectId, ticketId: args.id, mediaKeys: args.media.map(item => item.key) })),
    };
    const replay = await replayTicketRequest(ctx, request);
    if (replay) {
      requireOwnedUploadIntent(await ctx.db.get(args.uploadIntentId), actor, args.uploadIntentSecret);
      await requireAttachedMedia(ctx, args.uploadIntentId, args.media, replay.ticket._id);
      return { eventId: replay.receipt.eventId ?? null, version: replay.receipt.version };
    }
    const doc = await requireWritableTicket(ctx, actor, args.id);
    const intent = requireOwnedUploadIntent(
      await ctx.db.get(args.uploadIntentId),
      actor,
      args.uploadIntentSecret,
    );
    const media = [...doc.media, ...await acceptMedia(ctx, intent, args.media)];
    validateFiles(media);

    const now = Date.now();
    const changed = await applyTicketChange(ctx, {
      doc,
      expectedVersion: args.expectedVersion,
      changes: { media },
      action: "media_attached",
      author: { sessionId: session._id, ...actorFields(actor), createdVia: "codex" },
      now,
    });
    await attachIntentAssets(ctx, intent, doc._id);
    await commitTicketRequest(ctx, request, { ticketId: doc._id, ...changed });
    return changed;
  },
});

const statusArgs = {
  id: v.id("tickets"),
  status: ticketStatus,
  expectedVersion: v.number(),
  /** The open questions that whoever resolves it saw. A second question leaves the version as it was. */
  seenAsks: v.optional(v.array(v.id("customerAsks"))),
  /** The lines the customer reads; only with status done. */
  closing: v.optional(closingValidator),
  /** The version that fixed it, by name; only with status done. */
  fixedIn: v.optional(v.string()),
};

/** `by` is who wrote the closing lines, which no client says for itself. */
export async function changeStatus(ctx: MutationAccess, args: ObjectType<typeof statusArgs>, by: ClosingAuthor) {
  const { session, actor } = ctx;
  const doc = await ctx.db.get(args.id);
  if (!doc || doc.lifecycle !== "active" || !await projectInDeployment(ctx, doc.projectId)) throw new Error("TICKET_UNAVAILABLE");
  const currentVersion = requireCurrentVersion(doc, args.expectedVersion);
  if ((args.closing || args.fixedIn !== undefined) && args.status !== "done") throw new Error("INVALID_INPUT");
  if (doc.status === args.status) {
    // The lines go with the change that resolves. Dropping them here would look like they were sent.
    const saved = args.closing && await currentClosing(ctx, doc);
    if (args.closing && !(saved && sameClosing(saved, cleanClosing(args.closing)))) throw new Error("TICKET_RESOLVED");
    if (args.fixedIn !== undefined && await fixedIn(ctx, doc) !== args.fixedIn.trim()) throw new Error("TICKET_RESOLVED");
    return { eventId: null, version: currentVersion };
  }
  if (args.status === "done" && args.seenAsks && doc.openAsks?.some(ask => !args.seenAsks!.includes(ask.id))) throw new Error("VERSION_CONFLICT");

  const versionId = args.fixedIn === undefined ? undefined : (await requireVersion(ctx, doc.projectId, args.fixedIn))._id;
  const { eventId, version } = await applyTicketChange(ctx, {
    doc,
    versionId,
    expectedVersion: args.expectedVersion,
    changes: { status: args.status },
    action: "status_changed",
    author: { sessionId: session._id, ...actorFields(actor) },
    now: Date.now(),
    // Lines that go out exactly as the AI drafted them are the AI's.
    ...(args.closing ? { closing: { lines: args.closing, by: by === "staff" && await wasDrafted(ctx, doc._id, args.closing) ? "ai" : by } } : {}),
  });
  return { eventId, version };
}

export const updateTicketStatus = mutationOperation({
  args: statusArgs,
  handler: async (ctx, args) => await changeStatus(ctx, args, "staff"),
});

/** Staff triage control for the optional 1-100 urgency score. */
export const updateUrgencyScore = mutationOperation({
  args: {
    id: v.id("tickets"),
    urgencyScore: v.optional(v.number()),
    expectedVersion: v.number(),
  },
  handler: async (ctx, args) => {
    const { session, actor } = ctx;
    const doc = await requireWritableTicket(ctx, actor, args.id);
    const currentVersion = requireCurrentVersion(doc, args.expectedVersion);
    const urgencyScore = validateUrgencyScore(args.urgencyScore);
    if (doc.urgencyScore === urgencyScore) return { eventId: null, version: currentVersion };

    return await applyTicketChange(ctx, {
      doc,
      expectedVersion: args.expectedVersion,
      changes: { urgencyScore },
      action: "urgency_changed",
      author: { sessionId: session._id, ...actorFields(actor) },
      now: Date.now(),
    });
  },
});

export const undoUrgencyScore = mutationOperation({
  args: {
    eventId: v.id("ticketEvents"),
    expectedVersion: v.number(),
  },
  handler: async (ctx, args) => {
    const { session, actor } = ctx;
    const event = await ctx.db.get(args.eventId);
    if (!event || event.action !== "urgency_changed" || !event.before || !event.after) {
      throw new Error("URGENCY_UNDO_UNAVAILABLE");
    }
    const doc = await requireWritableTicket(ctx, actor, event.ticketId);
    requireCurrentVersion(doc, args.expectedVersion);
    if (doc.urgencyScore !== event.after.urgencyScore) throw new Error("URGENCY_UNDO_UNAVAILABLE");

    const { version } = await applyTicketChange(ctx, {
      doc,
      expectedVersion: args.expectedVersion,
      changes: { urgencyScore: event.before.urgencyScore },
      action: "urgency_undone",
      author: { sessionId: session._id, ...actorFields(actor) },
      sourceEventId: event._id,
      now: Date.now(),
    });
    return { version };
  },
});

export const undoTicketStatus = mutationOperation({
  args: {
    eventId: v.id("ticketEvents"),
    expectedVersion: v.number(),
  },
  handler: async (ctx, args) => {
    const { session, actor } = ctx;
    const event = await ctx.db.get(args.eventId);
    if (!event || event.action !== "status_changed" || !event.before || !event.after) {
      throw new Error("STATUS_UNDO_UNAVAILABLE");
    }
    const doc = await ctx.db.get(event.ticketId);
    if (!doc || doc.lifecycle !== "active" || !await projectInDeployment(ctx, doc.projectId)) throw new Error("TICKET_UNAVAILABLE");
    requireCurrentVersion(doc, args.expectedVersion);
    // A resolved Ticket has no open questions, so any there are now were asked since, and resolving would withdraw them.
    if (doc.status !== event.after.status || (event.before.status === "done" && doc.openAsks?.length)) throw new Error("STATUS_UNDO_UNAVAILABLE");

    const { version } = await applyTicketChange(ctx, {
      doc,
      expectedVersion: args.expectedVersion,
      changes: { status: event.before.status },
      action: "status_undone",
      author: { sessionId: session._id, ...actorFields(actor) },
      sourceEventId: event._id,
      now: Date.now(),
    });
    return { version };
  },
});

export const undoTicketEdit = mutationOperation({
  args: { eventId: v.id("ticketEvents"), expectedVersion: v.number() },
  handler: async (ctx, args) => {
    const { session, actor } = ctx;
    const event = await ctx.db.get(args.eventId);
    if (!event) throw new Error("TICKET_UNAVAILABLE");
    // Ownership is settled before the event itself is inspected, so undo cannot be
    // used to learn anything about another customer's audit trail.
    const doc = await requireWritableTicket(ctx, actor, event.ticketId);
    if (event.action !== "edited" || !event.before || !event.after) {
      throw new Error("EDIT_UNDO_UNAVAILABLE");
    }
    requireCurrentVersion(doc, args.expectedVersion);
    const { title, description } = event.before;
    if (description === undefined || doc.title !== event.after.title || doc.description !== event.after.description) {
      throw new Error("EDIT_UNDO_UNAVAILABLE");
    }
    const { version } = await applyTicketChange(ctx, {
      doc,
      expectedVersion: args.expectedVersion,
      changes: { title, description },
      action: "edit_undone",
      author: { sessionId: session._id, ...actorFields(actor) },
      sourceEventId: event._id,
      now: Date.now(),
    });
    return { version };
  },
});

export const editTicket = mutationOperation({
  args: {
    id: v.id("tickets"),
    title: v.string(),
    description: v.string(),
    expectedVersion: v.number(),
  },
  handler: async (ctx, args) => {
    const { session, actor } = ctx;
    const doc = await requireWritableTicket(ctx, actor, args.id);
    const currentVersion = requireCurrentVersion(doc, args.expectedVersion);
    const { title, description } = validateTicketText(args.title, args.description);
    if (title === doc.title && description === doc.description) return { version: currentVersion };

    const { eventId, version } = await applyTicketChange(ctx, {
      doc,
      expectedVersion: args.expectedVersion,
      changes: { title, description },
      action: "edited",
      author: { sessionId: session._id, ...actorFields(actor) },
      now: Date.now(),
    });
    return { eventId, version };
  },
});

/** An owning customer may reconcile archive outcomes without reading archived content. */
export const customerArchiveState = queryOperation({
  args: { id: v.id("tickets"), projectId: v.id("projects") },
  handler: async (ctx, args) => {
    const { actor } = ctx;
    if (actor.role !== "customer") return null;
    const row = await ctx.db.get(args.id);
    if (!row || row.projectId !== args.projectId || row.lifecycle === "purging" || !canReadTicket(actor, row)) return null;
    const project = await ctx.db.get(row.projectId);
    if (!project || project.archivedAt !== undefined || !await projectInDeployment(ctx, row.projectId)
      || !await isMember(ctx, row.projectId, actor)) return null;
    if (row.lifecycle === "archived") return { lifecycle: row.lifecycle, version: row.version };
    return { lifecycle: row.lifecycle, version: row.version, title: row.title, status: row.status, updatedAt: row.updatedAt };
  },
});

export const archiveTicket = mutationOperation({
  args: { id: v.id("tickets"), expectedVersion: v.number() },
  handler: async (ctx, args) => {
    const { session, actor } = ctx;
    const doc = await requireWritableTicket(ctx, actor, args.id);
    const now = Date.now();
    const { version } = await applyTicketChange(ctx, {
      doc,
      expectedVersion: args.expectedVersion,
      changes: { archivedAt: now, lifecycle: "archived" },
      action: "archived",
      author: { sessionId: session._id, ...actorFields(actor) },
      now,
    });
    return { version };
  },
});

type Writer = MutationCtx & { actor: LiveActor; session: Doc<"sessionAdmissions"> };

/** Callers settle who may restore this archived Ticket. */
async function restore(ctx: Writer, doc: Doc<"tickets">, expectedVersion: number) {
  const { session, actor } = ctx;
  const result = await applyTicketChange(ctx, {
    doc,
    expectedVersion,
    changes: { lifecycle: "active", archivedAt: undefined },
    action: "restored",
    author: { sessionId: session._id, ...actorFields(actor) },
    now: Date.now(),
    silentForCustomer: actor.role === "customer",
  });
  await ctx.db.patch(doc._id, { purgeBlocked: undefined });
  const failed = await ctx.db.query("mediaJobs").withIndex("by_scope", q => q.eq("resourceScope", `ticket:${doc._id}`).eq("state", "failed")).unique();
  if (failed) {
    // Restore ends this archive cycle. Retire its job and release the scope for a future cycle.
    await patchMediaJob(ctx, failed, { state: "superseded", resourceScope: `superseded:${failed._id}`,
      lastOutcome: undefined, updatedAt: Date.now() });
  }
  return result;
}

/** Staff restore any archived Ticket. */
export const restoreTicket = mutationOperation({
  args: { id: v.id("tickets"), expectedVersion: v.number() },
  handler: async (ctx, args) => {
    const doc = await ctx.db.get(args.id);
    if (!doc || !await projectInDeployment(ctx, doc.projectId)) throw new Error("TICKET_UNAVAILABLE");
    if (doc.lifecycle === "purging") throw new Error("TICKET_PURGING");
    if (doc.lifecycle !== "archived") throw new Error("TICKET_UNAVAILABLE");
    return await restore(ctx, doc, args.expectedVersion);
  },
});

/** Whether the customer's side put the Ticket in the archive. What staff archived stays theirs to restore. */
async function archivedByCustomer(ctx: QueryCtx | MutationCtx, ticketId: Id<"tickets">) {
  const event = await ctx.db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).order("desc")
    .filter(q => q.eq(q.field("action"), "archived")).first();
  return event?.actorCustomerId !== undefined;
}

export const restoreOwnTicket = mutationOperation({
  args: { id: v.id("tickets"), expectedVersion: v.number() },
  handler: async (ctx, args) => {
    assertCustomerActor(ctx.actor);
    const doc = await ctx.db.get(args.id);
    if (!doc || doc.lifecycle !== "archived" || !canReadTicket(ctx.actor, doc)
      || !await findUsableProject(ctx, ctx.actor, doc.projectId) || !await archivedByCustomer(ctx, doc._id)) {
      throw new Error("TICKET_UNAVAILABLE");
    }
    return await restore(ctx, doc, args.expectedVersion);
  },
});

const OWN_ARCHIVE_LIMIT = 20;
/** How far back it looks past the issues staff archived. */
const OWN_ARCHIVE_SCAN = 200;

/** The issues somebody of the customer archived and any of them can still bring back, newest first. */
export const ownArchivedTickets = queryOperation({
  args: { projectId: v.id("projects") },
  handler: async (ctx, args) => {
    const { actor } = ctx, customerId = assertCustomerActor(actor), { businessId } = actor;
    if (!await findUsableProject(ctx, actor, args.projectId)) return [];
    const archived = (businessId === undefined
      ? ctx.db.query("tickets").withIndex("by_owner_archived", q => q.eq("ownerCustomerId", customerId).eq("projectId", args.projectId).eq("lifecycle", "archived"))
      : ctx.db.query("tickets").withIndex("by_business_archived", q => q.eq("businessId", businessId).eq("projectId", args.projectId).eq("lifecycle", "archived"))).order("desc");
    const own: Doc<"tickets">[] = [];
    let scanned = 0;
    for await (const row of archived) {
      if (canReadTicket(actor, row) && await archivedByCustomer(ctx, row._id)) own.push(row);
      if (own.length === OWN_ARCHIVE_LIMIT || ++scanned === OWN_ARCHIVE_SCAN) break;
    }
    return own.map(row => ({
      _id: row._id, projectKey: row.projectKey, ticketNumber: row.ticketNumber, title: row.title, version: row.version,
      archivedAt: row.archivedAt!, restoreUntil: row.archivedAt! + ARCHIVE_RETENTION_MS,
    }));
  },
});

export const addAnnotation = mutationOperation({
  args: {
    id: v.id("tickets"),
    expectedVersion: v.number(),
    mediaIndex: v.number(),
    kind: v.union(v.literal("point"), v.literal("time")),
    x: v.optional(v.number()),
    y: v.optional(v.number()),
    time: v.optional(v.number()),
    text: v.string(),
  },
  handler: async (ctx, args) => {
    requireLegacyMedia();
    const { session, actor } = ctx;
    const doc = await requireWritableTicket(ctx, actor, args.id);

    const annotations = doc.annotations;
    const label = annotations.reduce((max, item) => Math.max(max, item.label), 0) + 1;
    const now = Date.now();
    const annotation = createAnnotationRecord(doc.media, args, label, crypto.randomUUID(), now);

    const { version, eventId: ticketEventId } = await applyTicketChange(ctx, {
      doc, expectedVersion: args.expectedVersion, changes: { annotations: [...annotations, annotation] },
      action: "annotation_changed", author: { sessionId: session._id, ...actorFields(actor) }, now,
    });

    await recordAnnotationEvent(ctx, {
      ticketEventId,
      ticketId: args.id,
      annotationId: annotation.id,
      action: "created",
      after: annotation,
      sessionId: session._id,
      ...actorFields(actor),
      createdAt: now,
    });

    return { annotationId: annotation.id, version };
  },
});

export const updateAnnotation = mutationOperation({
  args: {
    id: v.id("tickets"),
    expectedVersion: v.number(),
    annotationId: v.string(),
    text: v.optional(v.string()),
    x: v.optional(v.number()),
    y: v.optional(v.number()),
    time: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    requireLegacyMedia();
    const { session, actor } = ctx;
    const doc = await requireWritableTicket(ctx, actor, args.id);

    const index = (doc.annotations).findIndex((item) => item.id === args.annotationId);
    if (index < 0) throw new Error("COMMENT_NOT_FOUND");

    const annotations = [...doc.annotations];
    const before = annotations[index];
    const now = Date.now();
    const after = updateAnnotationRecord(before, args, now);
    annotations[index] = after;

    const { version, eventId: ticketEventId } = await applyTicketChange(ctx, {
      doc, expectedVersion: args.expectedVersion, changes: { annotations },
      action: "annotation_changed", author: { sessionId: session._id, ...actorFields(actor) }, now,
    });
    const eventId = await recordAnnotationEvent(ctx, {
      ticketEventId,
      ticketId: args.id,
      annotationId: args.annotationId,
      action: "updated",
      before,
      after,
      sessionId: session._id,
      ...actorFields(actor),
      createdAt: now,
    });
    return { eventId, version };
  },
});

export const undoAnnotationUpdate = mutationOperation({
  args: { eventId: v.id("annotationEvents"), expectedVersion: v.number() },
  handler: async (ctx, args) => {
    requireLegacyMedia();
    const { session, actor } = ctx;
    const event = await ctx.db.get(args.eventId);
    if (!event) throw new Error("TICKET_UNAVAILABLE");
    // Ownership first, for the same reason as undoTicketEdit.
    const doc = await requireWritableTicket(ctx, actor, event.ticketId);
    if (event.action !== "updated" || !event.before || !event.after) {
      throw new Error("COMMENT_UNDO_UNAVAILABLE");
    }
    const annotations = [...doc.annotations];
    const index = annotations.findIndex((annotation) => annotation.id === event.annotationId);
    if (index < 0 || annotations[index].deletedAt !== undefined) throw new Error("COMMENT_NOT_FOUND");
    if (annotations[index].updatedAt !== event.after.updatedAt) {
      throw new Error("COMMENT_UNDO_UNAVAILABLE");
    }
    const now = Date.now();
    const before = annotations[index];
    const after = { ...event.before, updatedAt: now };
    annotations[index] = after;
    const { eventId: ticketEventId } = await applyTicketChange(ctx, {
      doc, expectedVersion: args.expectedVersion, changes: { annotations },
      action: "annotation_changed", author: { sessionId: session._id, ...actorFields(actor) }, now,
    });
    await recordAnnotationEvent(ctx, {
      ticketEventId,
      ticketId: doc._id,
      annotationId: event.annotationId,
      action: "update_undone",
      before,
      after,
      sessionId: session._id,
      ...actorFields(actor),
      createdAt: now,
    });
  },
});

export const removeAnnotation = mutationOperation({
  args: {
    id: v.id("tickets"),
    expectedVersion: v.number(),
    annotationId: v.string(),
  },
  handler: async (ctx, args) => {
    requireLegacyMedia();
    const { session, actor } = ctx;
    const doc = await requireWritableTicket(ctx, actor, args.id);

    const index = (doc.annotations).findIndex((item) => item.id === args.annotationId);
    if (index < 0) throw new Error("COMMENT_NOT_FOUND");

    const annotations = [...doc.annotations];
    const before = annotations[index];
    const now = Date.now();
    const after = softDeleteAnnotationRecord(before, now);
    annotations[index] = after;
    const { version, eventId: ticketEventId } = await applyTicketChange(ctx, {
      doc, expectedVersion: args.expectedVersion, changes: { annotations },
      action: "annotation_changed", author: { sessionId: session._id, ...actorFields(actor) }, now,
    });
    await recordAnnotationEvent(ctx, {
      ticketEventId,
      ticketId: args.id,
      annotationId: args.annotationId,
      action: "deleted",
      before,
      after,
      sessionId: session._id,
      ...actorFields(actor),
      createdAt: now,
    });
    return { version };
  },
});

export const restoreAnnotation = mutationOperation({
  args: {
    id: v.id("tickets"),
    expectedVersion: v.number(),
    annotationId: v.string(),
  },
  handler: async (ctx, args) => {
    requireLegacyMedia();
    const { session, actor } = ctx;
    const doc = await requireWritableTicket(ctx, actor, args.id);

    const index = (doc.annotations).findIndex((item) => item.id === args.annotationId);
    if (index < 0) throw new Error("COMMENT_NOT_FOUND");

    const annotations = [...doc.annotations];
    const before = annotations[index];
    const now = Date.now();
    const after = restoreAnnotationRecord(before, now);
    annotations[index] = after;

    const { version, eventId: ticketEventId } = await applyTicketChange(ctx, {
      doc, expectedVersion: args.expectedVersion, changes: { annotations },
      action: "annotation_changed", author: { sessionId: session._id, ...actorFields(actor) }, now,
    });
    await recordAnnotationEvent(ctx, {
      ticketEventId,
      ticketId: args.id,
      annotationId: args.annotationId,
      action: "restored",
      before,
      after,
      sessionId: session._id,
      ...actorFields(actor),
      createdAt: now,
    });
    return { version };
  },
});

