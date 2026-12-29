/** Ticket planning, writes, numbering and audit. */

import type { MutationCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import { inboxEpoch } from "./inbox";
import { openForStaff, recordStatusEdge } from "./shop_rewards";
import { recordCustomerUpdate } from "./inbox";
import { linePlannedChanged, lineStatusChanged, restQuiet } from "./line_news";
import { countOpen, noteContact, ticketCustomer } from "./businesses";
import { countLoad } from "./staff_load";
import { recordClosing, removeClosing } from "./closings";
import { recordFix, recountFixes, removeFix } from "./versions";
import { refreshSearch } from "./ticket_search";
import { recountShared } from "./same_count";
import { ticketSearchFields } from "../../shared/search-pieces";
import { queueKey, todayKeys } from "../../shared/ticket-queue";
import type { Closing, ClosingAuthor } from "../../shared/ticket-closing";
import { askStatusHooks } from "./ask_hooks";
import { validateAnnotationBudget, type AnnotationRecord } from "../annotation_state";
import { requireLegacyMedia } from "../pilot_access";
import { requireCurrentVersion, ticketCustomerQueueGroup } from "../../shared/ticket-state";
import { startNeeds, waitsForOwner, declined, declinedClose } from "../../shared/request";

export type MediaItem = Doc<"tickets">["media"][number];

/** Each Project numbers its Tickets independently, from 1. */
export function projectCounterName(projectId: Id<"projects">) {
  return `project:${projectId}`;
}

async function allocateTicketNumber(ctx: MutationCtx, projectId: Id<"projects">) {
  const name = projectCounterName(projectId);
  const counter = await ctx.db
    .query("ticketCounters")
    .withIndex("by_name", (q) => q.eq("name", name))
    .unique();
  const now = Date.now();
  if (!counter) {
    await ctx.db.insert("ticketCounters", { name, nextNumber: 2, updatedAt: now });
    return 1;
  }
  await ctx.db.patch(counter._id, { nextNumber: counter.nextNumber + 1, updatedAt: now });
  return counter.nextNumber;
}

/** The audit-trail snapshot of a Ticket. A description can be long, so only a change to the text keeps it, and only a change of customer says who it was. The same goes for the kind and price steps. */
export function ticketState(doc: Doc<"tickets">, textChanged = false, customerChanged = false, quoteChanged = false) {
  return {
    title: doc.title,
    ...(textChanged ? { description: doc.description } : {}),
    status: doc.status,
    ...(doc.urgencyScore === undefined ? {} : { urgencyScore: doc.urgencyScore }),
    ...(doc.plannedFor === undefined ? {} : { plannedFor: doc.plannedFor }),
    ...(quoteChanged && doc.kind !== undefined ? { kind: doc.kind } : {}),
    ...(quoteChanged && doc.quote !== undefined ? { quote: doc.quote } : {}),
    version: doc.version,
    lifecycle: doc.lifecycle,
    mediaCount: doc.media.length,
    ...(doc.tagIds === undefined ? {} : { tagIds: doc.tagIds }),
    annotationCount: doc.annotations.length,
    ...(doc.archivedAt === undefined ? {} : { archivedAt: doc.archivedAt }),
    ...(customerChanged && doc.businessId !== undefined ? { businessId: doc.businessId } : {}),
    ...(customerChanged && doc.ownerCustomerId !== undefined ? { ownerCustomerId: doc.ownerCustomerId } : {}),
  };
}

/**
 * Who made a change, for the audit trail. Every path, including the Ticket CLI,
 * uses a real app session; `createdVia` records the integration boundary without
 * weakening attribution.
 */
type TicketAuthor = {
  sessionId: Id<"sessionAdmissions">;
  actorRole: "staff" | "customer";
  actorCustomerId?: Id<"customers">;
  actorStaffId?: Id<"staff">;
  createdVia?: NonNullable<Doc<"ticketEvents">["createdVia"]>;
};

/**
 * Annotations only ever arrive from the browser UI, so an annotation event always
 * has a session. This keeps `annotationEvents` unchanged and fails loudly rather
 * than recording an unattributable annotation.
 */
function requireSessionAuthor(author: TicketAuthor) {
  return {
    sessionId: author.sessionId,
    actorRole: author.actorRole,
    ...(author.actorCustomerId === undefined ? {} : { actorCustomerId: author.actorCustomerId }),
    ...(author.actorStaffId === undefined ? {} : { actorStaffId: author.actorStaffId }),
  };
}

export async function recordTicketEvent(
  ctx: MutationCtx,
  input: {
    ticketId: Id<"tickets">;
    action: "created" | "can_work" | "cannot_work" | TicketChangeAction;
    before?: Doc<"ticketEvents">["before"];
    after?: ReturnType<typeof ticketState>;
    sourceEventId?: Id<"ticketEvents">;
    reason?: string;
    createdAt: number;
  } & TicketAuthor,
) {
  return await ctx.db.insert("ticketEvents", input);
}

type TicketState = ReturnType<typeof ticketState>;

/** Ticket fields that versioned state mutations may change. */
type TicketChanges = Partial<
  Pick<Doc<"tickets">, "title" | "description" | "status" | "urgencyScore" | "plannedFor" | "media" | "annotations" | "archivedAt" | "lifecycle" | "tagIds"
    | "businessId" | "ownerCustomerId" | "writers" | "kind" | "quote">
>;

const changesText = (changes: TicketChanges) => changes.title !== undefined || changes.description !== undefined;
const changesQuote = (changes: TicketChanges) => "kind" in changes || "quote" in changes;
const changesCustomer = (changes: TicketChanges) => "businessId" in changes || "ownerCustomerId" in changes;

type TicketChangeAction =
  | "tags_changed"
  | "media_attached"
  | "edited"
  | "edit_undone"
  | "urgency_changed"
  | "urgency_undone"
  | "planned_changed"
  | "planned_undone"
  | "status_changed"
  | "status_undone"
  | "archived"
  | "restored"
  | "annotation_changed"
  | "customer_changed"
  | "customer_undone"
  | "purge_claimed"
  | "kind_changed"
  | "kind_undone"
  | "quote_changed"
  | "quote_undone";

type TicketChangePlan<Changes extends TicketChanges> = {
  version: number;
  updatedAt: number;
  patch: Changes & { version: number; updatedAt: number };
  before: TicketState;
  after: TicketState;
};

/**
 * Plans a versioned Ticket change without writing to the database. The row patch
 * and audit snapshot are derived from the same changes so they cannot drift.
 */
export function planTicketChange<Changes extends TicketChanges>(input: {
  doc: Doc<"tickets">;
  expectedVersion: number;
  changes: Changes;
  now: number;
}): TicketChangePlan<Changes> {
  const version = requireCurrentVersion(input.doc, input.expectedVersion) + 1;
  const textChanged = changesText(input.changes), customerChanged = changesCustomer(input.changes), quoteChanged = changesQuote(input.changes);
  return {
    version,
    updatedAt: input.now,
    patch: { ...input.changes, version, updatedAt: input.now },
    before: ticketState(input.doc, textChanged, customerChanged, quoteChanged),
    after: ticketState({ ...input.doc, ...input.changes, version, updatedAt: input.now }, textChanged, customerChanged, quoteChanged),
  };
}

export const TICKET_TOTAL_SHARDS = 16;

function pickTotalShard() {
  return Math.floor(Math.random() * TICKET_TOTAL_SHARDS);
}

async function changeTotal(ctx: MutationCtx, projectId: Id<"projects">, status: Doc<"tickets">["status"], delta: number) {
  const shard = pickTotalShard();
  const total = await ctx.db.query("ticketTotals")
    .withIndex("by_project_status_shard", q => q.eq("projectId", projectId).eq("status", status).eq("shard", shard)).unique();
  if (total) await ctx.db.patch(total._id, { count: total.count + delta });
  else await ctx.db.insert("ticketTotals", { projectId, status, shard, count: delta });
}

/** Applies one versioned Ticket patch and records its matching audit event. */
export async function applyTicketChange(
  ctx: MutationCtx,
  input: {
    doc: Doc<"tickets">;
    expectedVersion: number;
    changes: TicketChanges;
    action: TicketChangeAction;
    author: TicketAuthor;
    sourceEventId?: Id<"ticketEvents">;
    reason?: string;
    now: number;
    /** The owner made this change, or hears of it another way. */
    silentForCustomer?: boolean;
    /** Who the shop counts as resolving, when the author only undoes their own reopen. */
    rewardAuthor?: { actorStaffId?: Id<"staff"> };
    /** The status a question had taken away, given back: no new start of work. */
    restoring?: boolean;
    /** What the customer reads about this close. Only a change to done takes it. */
    closing?: { lines: Closing; by: ClosingAuthor };
    /** The version that fixed it. Only a change to done takes it. */
    versionId?: Id<"projectVersions">;
  },
) {
  if (input.changes.media !== undefined || input.changes.annotations !== undefined) requireLegacyMedia();
  if (input.changes.annotations) validateAnnotationBudget(input.changes.annotations);
  // A Request starts once both said yes, or an Owner lets it go on. The customer's "not fixed" and every Undo pass.
  if (input.action === "status_changed" && input.changes.status === "in_progress" && !input.restoring && input.author.actorRole === "staff"
    && input.doc.status !== "done" && input.doc.status !== "in_progress" && startNeeds(input.doc)) throw new Error("PRICE_NOT_AGREED");
  const plan = planTicketChange(input);
  if ((input.closing || input.versionId) && (plan.before.status === "done" || plan.after.status !== "done")) throw new Error("INVALID_INPUT");
  if (input.doc.routingClassification && (changesText(input.changes)
    || input.changes.media !== undefined || input.changes.annotations !== undefined)) {
    Object.assign(plan.patch, { routingClassification: {
      ...input.doc.routingClassification, reviewed: false,
    } });
  }
  const visibilityVersion = (input.doc.inboxVisibilityVersion ?? 0)
    + Number(plan.before.lifecycle !== plan.after.lifecycle);
  const latestReply = input.doc.latestReply;
  const endedWaiting = plan.before.status === "waiting" && plan.after.status !== "waiting";
  const turnPatch = {
    ...(endedWaiting && latestReply ? {
      latestReply: { ...latestReply, awaitingCustomer: false, answeredCustomerRequest: undefined },
    } : {}),
  };
  Object.assign(turnPatch, await askStatusHooks(ctx, {
    doc: { ...input.doc, ...turnPatch }, before: plan.before.status, after: plan.after.status,
    undoneEventId: input.action === "status_undone" ? input.sourceEventId : undefined, now: plan.updatedAt,
  }));
  // Opened again after it was resolved counts as coming back; taking that opening back does not.
  const again = plan.before.status === "done" && plan.after.status !== "done" && input.action === "status_changed" ? 1
    : plan.before.status !== "done" && plan.after.status === "done" && input.action === "status_undone" ? -1 : 0;
  if (plan.after.status === "done" && plan.before.status !== "done" && input.action === "status_changed") Object.assign(turnPatch, { doneAt: plan.updatedAt });
  if (again) Object.assign(turnPatch, { cameBack: Math.max(0, (input.doc.cameBack ?? 0) + again) || undefined });
  // Declined by the customer: closing it claims no fix.
  const saidNo = declined(input.doc);
  const next = { ...input.doc, ...input.changes };
  const waits = next.lifecycle === "active" && plan.after.status !== "done" && waitsForOwner(next);
  if (waits || input.doc.okWaits !== undefined) Object.assign(turnPatch, { okWaits: waits ? next.quote!.price!.at : undefined });
  await ctx.db.patch(input.doc._id, {
    ...plan.patch, inboxVisibilityVersion: visibilityVersion, ...turnPatch,
    ...todayKeys({ ...input.doc, ...turnPatch, ...plan.patch }),
    customerQueueGroup: ticketCustomerQueueGroup({ ...input.doc, ...turnPatch, status: plan.after.status }),
    queueKey: queueKey({ ...input.doc, ...plan.patch }),
  });
  if (plan.before.status !== plan.after.status || plan.before.lifecycle !== plan.after.lifecycle) {
    if (plan.before.lifecycle === "active") await changeTotal(ctx, input.doc.projectId, plan.before.status, -1);
    if (plan.after.lifecycle === "active") await changeTotal(ctx, input.doc.projectId, plan.after.status, 1);
  }
  await countOpen(ctx, input.doc, { ...input.doc, ...input.changes });
  await countLoad(ctx, input.doc, { ...input.doc, ...plan.patch });
  if (input.doc.sharedId && (plan.before.lifecycle !== plan.after.lifecycle || changesCustomer(input.changes))) await recountShared(ctx, input.doc.sharedId);
  const eventId = await recordTicketEvent(ctx, {
    ticketId: input.doc._id,
    action: input.action,
    before: { ...plan.before, ...(input.doc.customerCheck ? { customerCheck: input.doc.customerCheck } : {}) },
    after: plan.after,
    ...input.author,
    ...(input.sourceEventId === undefined ? {} : { sourceEventId: input.sourceEventId }),
    ...(input.reason === undefined ? {} : { reason: input.reason }),
    createdAt: plan.updatedAt,
  });
  if (input.closing) await recordClosing(ctx, {
    ticketId: input.doc._id, eventId, ...input.closing, sessionId: input.author.sessionId, staffId: input.author.actorStaffId, createdAt: plan.updatedAt,
  });
  if (input.versionId) await recordFix(ctx, { versionId: input.versionId, ticketId: input.doc._id, eventId });
  // Undoing a close leaves its event behind, so the lines and the version go by hand.
  if (input.action === "status_undone" && plan.before.status === "done") {
    await removeClosing(ctx, input.doc._id, input.sourceEventId!);
    await removeFix(ctx, input.doc._id, input.sourceEventId!);
  }
  if ((plan.before.status === "done") !== (plan.after.status === "done") || plan.before.lifecycle !== plan.after.lifecycle
    || declinedClose(input.doc) !== declinedClose(next)) await recountFixes(ctx, input.doc._id);
  // Resolving, reopening and their Undo change which closing lines stand.
  if (changesText(input.changes) || (plan.before.status === "done") !== (plan.after.status === "done")) await refreshSearch(ctx, input.doc._id);
  await recordStatusEdge(ctx, { doc: input.doc, before: plan.before, after: plan.after, author: input.rewardAuthor ?? input.author, now: plan.updatedAt });
  if (!input.silentForCustomer && plan.after.lifecycle === "active" && (plan.before.status !== plan.after.status || input.action === "restored")) {
    await recordCustomerUpdate(ctx, input.doc, eventId, plan.after.status, visibilityVersion, input.action === "restored");
  }
  if (plan.after.lifecycle === "active" && plan.before.status !== plan.after.status) await lineStatusChanged(ctx, input.doc._id, { silent: input.silentForCustomer === true || saidNo && plan.after.status === "done", closed: input.closing !== undefined || input.versionId !== undefined });
  if (plan.before.status !== plan.after.status || plan.before.lifecycle !== plan.after.lifecycle) await restQuiet(ctx, input.doc._id);
  if (plan.before.plannedFor !== plan.after.plannedFor) await linePlannedChanged(ctx, input.doc._id);
  return { eventId, version: plan.version };
}

export async function recordAnnotationEvent(
  ctx: MutationCtx,
  input: {
    ticketId: Id<"tickets">;
    ticketEventId?: Id<"ticketEvents">;
    annotationId: string;
    action: "created" | "updated" | "deleted" | "restored" | "update_undone";
    before?: AnnotationRecord;
    after?: AnnotationRecord;
    sessionId: Id<"sessionAdmissions">;
    actorRole: "staff" | "customer";
    actorCustomerId?: Id<"customers">;
    actorStaffId?: Id<"staff">;
    createdAt: number;
  },
) {
  return await ctx.db.insert("annotationEvents", input);
}

type NewTicket = {
  /** Checked by the caller with `canUseProject`. */
  project: Pick<Doc<"projects">, "_id" | "key" | "inboxVisibilityVersion">;
  title: string;
  description: string;
  media: MediaItem[];
  annotations?: AnnotationRecord[];
  routingClassification?: Doc<"tickets">["routingClassification"];
  /**
   * Derived from the actor, a verified integration mapping, or what staff chose. The customer of a person is
   * read here, so nobody who makes a Ticket can forget it.
   */
  ownership:
    | { origin: "customer"; ownerCustomerId: Id<"customers">; businessId?: Id<"businesses"> }
    | { origin: "staff"; ownerCustomerId?: Id<"customers">; businessId?: Id<"businesses"> };
  kind?: Doc<"tickets">["kind"];
  /** How they told a colleague, who writes it down for them. */
  toldVia?: Doc<"tickets">["toldVia"];
  author: TicketAuthor;
  now: number;
};

/**
 * Inserts a ticket in status `new` with its ticket number, then writes the
 * `created` audit events for the ticket and any annotations it starts with.
 * Callers own their own validation and any upload bookkeeping.
 */
export async function createTicketRecord(ctx: MutationCtx, input: NewTicket) {
  const annotations = input.annotations ?? [];
  if (input.media.length || annotations.length) requireLegacyMedia();
  validateAnnotationBudget(annotations);
  const customer = await ticketCustomer(ctx, input.ownership);
  const ticketNumber = await allocateTicketNumber(ctx, input.project._id);
  const ticketId = await ctx.db.insert("tickets", {
    projectId: input.project._id,
    projectKey: input.project.key,
    title: input.title,
    ...ticketSearchFields(input),
    lifecycle: "active",
    description: input.description,
    status: "new",
    customerQueueGroup: "active",
    queueKey: queueKey({ status: "new", createdAt: input.now }),
    ...todayKeys({ status: "new", updatedAt: input.now }),
    ticketNumber,
    media: input.media,
    annotations,
    version: 0,
    ...(input.routingClassification ? { routingClassification: input.routingClassification } : {}),
    origin: input.ownership.origin,
    ...customer,
    ...(input.kind === undefined ? {} : { kind: input.kind }),
    ...(input.toldVia === undefined ? {} : { toldVia: input.toldVia }),
    ...(input.author.createdVia === undefined ? {} : { createdVia: input.author.createdVia }),
    createdAt: input.now,
    updatedAt: input.now,
  });
  await changeTotal(ctx, input.project._id, "new", 1);
  const created = await ctx.db.get(ticketId);
  if (!created) throw new Error("CREATE_TICKET_FAILED");
  await countOpen(ctx, null, created);
  await countLoad(ctx, null, created);
  const told = input.toldVia ?? (input.author.actorRole === "customer" && input.author.createdVia !== "line" ? "app" : undefined);
  if (told) await noteContact(ctx, created, told, input.now);

  await recordTicketEvent(ctx, {
    ticketId,
    action: "created",
    after: ticketState(created),
    ...input.author,
    createdAt: input.now,
  });
  if (input.author.actorRole === "staff" && input.author.actorStaffId) await openForStaff(ctx, input.author.actorStaffId, input.now, ticketId);
  const pilotEpoch = await inboxEpoch(ctx);
  await ctx.scheduler.runAfter(0, internal.staff_inbox.deliverIntake, {
    ticketId,
    projectVisibilityVersion: input.project.inboxVisibilityVersion ?? 0,
    ticketVisibilityVersion: created.inboxVisibilityVersion ?? 0,
    ...(pilotEpoch === undefined ? {} : { pilotEpoch }),
  });
  for (const annotation of annotations) {
    await recordAnnotationEvent(ctx, {
      ticketId,
      annotationId: annotation.id,
      action: "created",
      after: annotation,
      ...requireSessionAuthor(input.author),
      createdAt: input.now,
    });
  }

  return created;
}
