import { v } from "convex/values";
import { todayKeys } from "../../shared/ticket-queue";
import { paginationOptsValidator } from "convex/server";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { actorFields, hasCustomer, type LiveActor } from "../authz";
import { hasLegacyAccess, requireLegacyMedia } from "../pilot_access";
import { createAnnotationRecord } from "../annotation_state";
import { annotationCreateInputValidator, messageEvidenceValidator, messageLinkValidator, storedMediaValidator } from "../schema";
import { expectsPlainAnswer, requireCurrentVersion, ticketCustomerQueueGroup } from "../../shared/ticket-state";
import { messageAsk } from "./asks";
import { customerWriterReader } from "./businesses";
import { recordCustomerAlert } from "./inbox";
import { keyNameReader } from "./key_audit";
import { lineWriterReader, type LineWriter } from "./line_people";
import { notifyStaffReply } from "./staff_inbox";
import { validateFiles } from "../../shared/media-policy";
import type { PageTitle } from "../../shared/ticket-pages";
import { messageEvidenceKey, normalizeMessageEvidence } from "../../shared/ticket-evidence";
import { MAX_REPLY_LENGTH, MAX_REPLY_PARTS, partRequestId } from "../../shared/reply-text";
import { normalizeTicketReplyUrl } from "../../shared/ticket-reply-link";
import { normalizeRequestId } from "../ticket_requests";
import { acceptMedia, attachIntentAssets, requireAttachedMedia, requireOwnedUploadIntent } from "./media";
import { withAddresses } from "./media_files";
import { readableTicket } from "./operations";
import { ticketExcerpt } from "./reads";
import { pageLink, pageVisible } from "./pages";
import { requireUsableProject } from "./projects";
import { applyTicketChange, recordAnnotationEvent } from "./tickets";
import { latestStaffRequest } from "./turn";
import { mutationOperation, queryOperation } from "./operation";

const QUOTE_EXCERPT = 200;

type Message = Doc<"ticketMessages">;
type StoredLink = NonNullable<Message["link"]>;
type StoredEvidence = NonNullable<Message["evidence"]>;
export type HydratedLink =
  | { kind: "external"; url: string }
  /** `template`: opens inside the app. Without it only `url` opens the page. Neither: this reader cannot open it now. */
  | { kind: "page"; pageId: Id<"ticketPages">; title: PageTitle; url?: string; template?: string; preview?: string };

export type HydratedEvidence =
  | { kind: "media"; available: true; mediaKey: string; mediaName: string; mediaType: string }
  | { kind: "media"; available: false }
  | {
      kind: "annotation";
      available: true;
      annotationId: string;
      annotationKind: "point" | "time";
      label: number;
      mediaKey: string;
      mediaName: string;
      mediaType: string;
      text: string;
      time?: number;
    }
  | { kind: "annotation"; available: false };

function normalizeLink(link: StoredLink | undefined): StoredLink | undefined {
  if (!link) return undefined;
  return link.kind === "external" ? { kind: "external", url: normalizeTicketReplyUrl(link.url) } : { kind: "page", pageId: link.pageId };
}

const linkKey = (link: StoredLink | undefined) => !link ? "" : link.kind === "external" ? `external:${link.url}` : `page:${link.pageId}`;

const sameKeys = (a: string[] | undefined, b: string[]) => (a ?? []).length === b.length && b.every((key, i) => a![i] === key);

function hydrateEvidence(ticket: Doc<"tickets">, evidence: StoredEvidence | undefined, legacyAccess: boolean): HydratedEvidence | undefined {
  if (!evidence || !legacyAccess) return undefined;
  if (evidence.kind === "media") {
    const file = ticket.media.find(item => item.key === evidence.mediaKey);
    if (!file) return { kind: "media", available: false };
    return { kind: "media", available: true, mediaKey: file.key, mediaName: file.name, mediaType: file.type };
  }
  const note = ticket.annotations.find(item => item.id === evidence.annotationId && item.deletedAt === undefined);
  const file = note ? ticket.media[note.mediaIndex] : undefined;
  if (!note || !file) return { kind: "annotation", available: false };
  return {
    kind: "annotation",
    available: true,
    annotationId: note.id,
    annotationKind: note.kind,
    label: note.label,
    mediaKey: file.key,
    mediaName: file.name,
    mediaType: file.type,
    text: ticketExcerpt(note.text, QUOTE_EXCERPT),
    ...(note.kind === "time" && note.time !== undefined ? { time: note.time } : {}),
  };
}

async function hydrateLink(ctx: QueryCtx, ticketId: Id<"tickets">, link: StoredLink | undefined, hostedPagesEnabled: boolean, reader: "staff" | "customer"): Promise<HydratedLink | undefined> {
  if (!link) return undefined;
  if (link.kind === "external") return { kind: "external", url: link.url };
  if (!hostedPagesEnabled) return undefined;
  const page = await ctx.db.get(link.pageId);
  // Only this Ticket's own pages are hydrated; anything else reads as unavailable.
  if (!page || page.ticketId !== ticketId || !pageVisible(page, reader)) return { kind: "page", pageId: link.pageId, title: "" };
  const open = page.state === "published";
  let url: string | undefined;
  if (open) {
    try { url = pageLink(page); } catch { url = undefined; }
  }
  return { kind: "page", pageId: page._id, title: page.title ?? page.entryPath, ...(url ? { url } : {}),
    ...(open && page.template ? { template: page.template, ...(page.preview ? { preview: page.preview } : {}) } : {}) };
}

export const pageMessages = queryOperation({
  args: { id: v.id("tickets"), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    const ticket = await readableTicket(ctx, ctx.actor, args.id);
    const project = ticket && await ctx.db.get(ticket.projectId);
    if (!ticket || !hasCustomer(ticket) || !project || project.archivedAt !== undefined) {
      return { page: [], isDone: true, continueCursor: "" };
    }
    const { numItems } = args.paginationOpts;
    if (!Number.isInteger(numItems) || numItems < 1 || numItems > 30) throw new Error("INVALID_INPUT");
    const result = await ctx.db.query("ticketMessages").withIndex("by_ticket", q => q.eq("ticketId", args.id))
      .order("desc").paginate({ ...args.paginationOpts, maximumRowsRead: 30, maximumBytesRead: 256_000 });
    const legacyAccess = await hasLegacyAccess(ctx);
    const mediaByKey = new Map(legacyAccess ? (await withAddresses(ticket.media, ctx.session._id, ticket._id)).map(item => [item.key, item]) : []);
    // Staff see which replies an agent sent with a Ticket key. A customer reads every reply as the team's.
    const keyName = ctx.actor.role === "staff" ? keyNameReader(ctx) : undefined;
    // And which replies somebody wrote in the LINE chat.
    const lineWriter = ctx.actor.role === "staff" ? lineWriterReader(ctx) : undefined;
    const customerWriter = customerWriterReader(ctx, ticket);
    const page = await Promise.all(result.page.map(async row => {
      const key = await keyName?.(row.authorSessionId);
      const line: Partial<LineWriter> = await lineWriter?.(row.authorSessionId) ?? {};
      const quoted = row.inReplyTo ? await ctx.db.get(row.inReplyTo) : null;
      const ask = row.askId && await messageAsk(ctx, ticket._id, row.askId, ctx.actor.role);
      const quotedAsk = quoted?.askId && await messageAsk(ctx, ticket._id, quoted.askId, ctx.actor.role);
      const hidden = (value: typeof ask) => ctx.actor.role === "customer" && value?.state === "withdrawn";
      const quote = quoted && quoted.ticketId === ticket._id ? {
        id: quoted._id, role: quoted.role, body: hidden(quotedAsk) ? "" : ticketExcerpt(quoted.body, QUOTE_EXCERPT),
        ...await customerWriter(quoted, quoted.authorSessionId),
        ...(quoted.link ? { link: await hydrateLink(ctx, ticket._id, quoted.link, legacyAccess, ctx.actor.role) } : {}),
        ...(quoted.mediaKeys?.some(key => mediaByKey.has(key)) ? { hasMedia: true } : {}),
      } : undefined;
      const link = await hydrateLink(ctx, ticket._id, row.link, legacyAccess, ctx.actor.role);
      const evidence = hydrateEvidence(ticket, row.evidence, legacyAccess);
      return {
        _id: row._id, _creationTime: row._creationTime, role: row.role, body: hidden(ask) ? "" : row.body,
        ...(key ? { keyName: key } : {}),
        ...await customerWriter(row, row.authorSessionId),
        ...line,
        ...(ask ? { ask } : {}),
        ...(row.inReplyTo ? { inReplyTo: row.inReplyTo } : {}),
        ...(quote ? { quote } : {}),
        ...(link ? { link } : {}),
        ...(evidence ? { evidence } : {}),
        media: (row.mediaKeys ?? []).flatMap(key => mediaByKey.get(key) ?? []),
        ...(row.requestReply === undefined ? {} : { requestReply: row.requestReply }),
      };
    }));
    return { ...result, page };
  },
});

const PROGRESS_EVENTS = 60;
const PROGRESS_LINES = 30;

/**
 * Status changes to show between the messages, newest first. A change that was taken back is not one, and in Waiting
 * the question itself is the news. It says which side made a change, never who.
 */
export const ticketProgress = queryOperation({
  args: { id: v.id("tickets") },
  handler: async (ctx, { id }) => {
    const ticket = await readableTicket(ctx, ctx.actor, id);
    if (!ticket || !hasCustomer(ticket)) return [];
    const events = await ctx.db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", id)).order("desc").take(PROGRESS_EVENTS);
    const undone = new Set(events.flatMap(event => event.action === "status_undone" && event.sourceEventId ? [event.sourceEventId] : []));
    return events.flatMap(event => {
      const { before, after, action } = event;
      if (!before || !after || before.status === after.status || after.status === "waiting" || action === "status_undone" || undone.has(event._id)) return [];
      // Messages sort by this time too, and rows of one call share it.
      return [{ id: event._id, at: event._creationTime, status: after.status, by: event.actorRole === "customer" ? "customer" as const : "team" as const }];
    }).slice(0, PROGRESS_LINES);
  },
});

/** The newest thread messages, oldest first, for one-shot staff tool reads. */
export async function recentMessages(ctx: QueryCtx & { actor: LiveActor }, ticket: Doc<"tickets">, limit: number) {
  if (!hasCustomer(ticket) || limit < 1) return { messages: [], hasMore: false };
  const rows = await ctx.db.query("ticketMessages").withIndex("by_ticket", q => q.eq("ticketId", ticket._id))
    .order("desc").take(limit + 1);
  const legacyAccess = await hasLegacyAccess(ctx);
  const mediaByKey = new Map(legacyAccess ? ticket.media.map(item => [item.key, item.name]) : []);
  const lineWriter = lineWriterReader(ctx), customerWriter = customerWriterReader(ctx, ticket);
  const messages = await Promise.all(rows.slice(0, limit).reverse().map(async row => {
    const line = await lineWriter(row.authorSessionId);
    const link = await hydrateLink(ctx, ticket._id, row.link, legacyAccess, "staff");
    const files = (row.mediaKeys ?? []).flatMap(key => mediaByKey.get(key) ?? []);
    return {
      role: row.role, body: row.body, at: row._creationTime, ...await customerWriter(row, row.authorSessionId),
      ...(line ? { lineName: line.lineName, ...(line.lineTeam ? { lineTeam: line.lineTeam } : {}) } : {}),
      ...(link?.url ? { link: link.url } : {}),
      ...(files.length ? { files } : {}),
      ...(row.requestReply ? { asked: true as const } : {}),
    };
  }));
  return { messages, hasMore: rows.length > limit };
}

export const openReplyRequest = queryOperation({
  args: { id: v.id("tickets") },
  handler: async (ctx, { id }) => {
    const ticket = await readableTicket(ctx, ctx.actor, id);
    if (!ticket || !hasCustomer(ticket) || ticket.lifecycle !== "active" || ticket.status !== "waiting" || !ticket.latestReply?.awaitingCustomer) return null;
    const project = await ctx.db.get(ticket.projectId);
    if (!project || project.archivedAt !== undefined) return null;
    const row = await latestStaffRequest(ctx, id);
    if (!row) return null;
    const link = row.link && await hydrateLink(ctx, id, row.link, await hasLegacyAccess(ctx), ctx.actor.role);
    return { _id: row._id, body: row.body, ...(link ? { link } : {}) };
  },
});

/** The message this request id already sent on the Ticket: a repeated call is a retry. */
export const messageSentBy = (ctx: QueryCtx, ticketId: Id<"tickets">, requestId: string) => sentAs(ctx, ticketId, normalizeRequestId(requestId));

const sentAs = async (ctx: QueryCtx, ticketId: Id<"tickets">, requestId: string) => await ctx.db.query("ticketMessages")
  .withIndex("by_ticket_request", q => q.eq("ticketId", ticketId).eq("requestId", requestId)).unique();

export const sendMessage = mutationOperation({
  args: {
    id: v.id("tickets"), body: v.string(), requestId: v.string(),
    /** The rest of a text too long for one message, in order. The first message keeps the quote, link, files and answer. */
    more: v.optional(v.array(v.string())),
    expectedVersion: v.optional(v.number()), inReplyTo: v.optional(v.id("ticketMessages")),
    requestReply: v.optional(v.boolean()),
    answeringRequest: v.optional(v.boolean()),
    answerRequest: v.optional(v.union(v.id("ticketMessages"), v.null())),
    link: v.optional(messageLinkValidator),
    evidence: v.optional(messageEvidenceValidator),
    media: v.optional(v.array(storedMediaValidator)),
    /** Notes on the sent files. `mediaIndex` counts within `media`. */
    annotations: v.optional(v.array(annotationCreateInputValidator)),
    uploadIntentId: v.optional(v.id("uploadIntents")),
    uploadIntentSecret: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const { actor } = ctx;
    const ticket = await readableTicket(ctx, actor, args.id);
    if (!ticket || !hasCustomer(ticket) || ticket.lifecycle !== "active") throw new Error("TICKET_UNAVAILABLE");
    await requireUsableProject(ctx, actor, ticket.projectId);

    // Validate shape and role before touching pages, intents or storage receipts.
    const body = args.body.trim();
    const media = args.media ?? [];
    const hasMedia = media.length > 0 || args.uploadIntentId !== undefined || args.uploadIntentSecret !== undefined;
    if (actor.role === "customer" && (args.requestReply === true || args.link?.kind === "page")) throw new Error("STAFF_ONLY");
    if ((args.answeringRequest && actor.role !== "customer") || (!args.answeringRequest && args.answerRequest !== undefined)) throw new Error("INVALID_INPUT");
    if (args.answeringRequest && args.expectedVersion === undefined) throw new Error("VERSION_CONFLICT");
    const answerVersion = args.answeringRequest ? args.expectedVersion : undefined;
    const requestReply = actor.role === "staff" ? args.requestReply ?? true : undefined;
    const link = normalizeLink(args.link);
    const evidence = normalizeMessageEvidence(args.evidence);
    if (body.length > MAX_REPLY_LENGTH || (!body && !link && !hasMedia)) throw new Error("INVALID_INPUT");
    const more = (args.more ?? []).map(text => text.trim());
    if (more.length >= MAX_REPLY_PARTS || (more.length && !body) || more.some(text => !text || text.length > MAX_REPLY_LENGTH)) throw new Error("INVALID_INPUT");
    if (evidence) {
      requireLegacyMedia();
      if (!await hasLegacyAccess(ctx)) throw new Error("PILOT_MEDIA_DISABLED");
    }
    if (args.annotations?.length && !hasMedia) throw new Error("INVALID_INPUT");
    if (hasMedia) {
      requireLegacyMedia();
      if (!media.length) throw new Error("UPLOAD_INCOMPLETE");
      if (args.uploadIntentId === undefined || args.uploadIntentSecret === undefined) throw new Error("UPLOAD_INTENT_INVALID");
    }
    const mediaKeys = media.map(item => item.key);
    const requestId = normalizeRequestId(args.requestId);
    const partId = (index: number) => partRequestId(requestId, index);

    const previous = await messageSentBy(ctx, args.id, requestId);
    if (previous) {
      if (previous.role !== actor.role || previous.customerId !== actor.customerId || previous.staffId !== actor.staffId
        || previous.body !== body || previous.inReplyTo !== args.inReplyTo || previous.requestReply !== requestReply
        || linkKey(previous.link) !== linkKey(link) || messageEvidenceKey(previous.evidence) !== messageEvidenceKey(evidence)
        || !sameKeys(previous.mediaKeys, mediaKeys)
        || previous.answerVersion !== answerVersion || previous.answerRequest !== args.answerRequest || previous.uploadIntentId !== args.uploadIntentId) throw new Error("REQUEST_ID_CONFLICT");
      // All parts were saved together, so a retry has the same ones and no other.
      const parts = await Promise.all(Array.from({ length: MAX_REPLY_PARTS - 1 }, (_, index) => sentAs(ctx, args.id, partId(index))));
      if (parts.some((part, index) => part?.body !== more[index])) throw new Error("REQUEST_ID_CONFLICT");
      if (hasMedia) {
        requireOwnedUploadIntent(await ctx.db.get(args.uploadIntentId!), actor, args.uploadIntentSecret!);
        await requireAttachedMedia(ctx, args.uploadIntentId!, media, ticket._id);
      }
      return previous._id;
    }

    if (ticket.status === "done") throw new Error("TICKET_RESOLVED");
    const replyTarget = args.inReplyTo && await ctx.db.get(args.inReplyTo);
    if (args.inReplyTo && (!replyTarget || replyTarget.ticketId !== ticket._id)) throw new Error("INVALID_INPUT");
    // The Ticket may change while a customer's photos upload. Refusing them then would mean uploading them again.
    const lateFiles = actor.role === "customer" && hasMedia;
    const expectsAnswer = actor.role === "customer" && expectsPlainAnswer(ticket);
    // Late files may also find a new question. They are no answer to it, so it stays open.
    const answers = Boolean(args.answeringRequest);
    if (answers !== expectsAnswer && (answers || !lateFiles)) throw new Error("VERSION_CONFLICT");
    if (answers) {
      // The answer names the question it is for, apart from any message it quotes.
      if (!lateFiles) requireCurrentVersion(ticket, args.expectedVersion!);
      const request = ticket.latestReply?.awaitingCustomer ? await latestStaffRequest(ctx, args.id) : null;
      if (args.answerRequest === undefined || args.answerRequest !== (request?._id ?? null)
        || (ticket.latestReply?.awaitingCustomer && !request)) throw new Error("VERSION_CONFLICT");
    }
    let priced = false;
    if (link?.kind === "page") {
      if (!await hasLegacyAccess(ctx)) throw new Error("PAGE_UNAVAILABLE");
      const page = await ctx.db.get(link.pageId);
      if (!page || page.ticketId !== ticket._id || page.audience || page.state !== "published") throw new Error("PAGE_UNAVAILABLE");
      priced = page.priced === true;
    }
    if (evidence?.kind === "media") {
      if (!ticket.media.some(item => item.key === evidence.mediaKey)) throw new Error("MEDIA_UNAVAILABLE");
    } else if (evidence?.kind === "annotation") {
      const note = ticket.annotations.find(item => item.id === evidence.annotationId && item.deletedAt === undefined);
      if (!note || !ticket.media[note.mediaIndex]) throw new Error("COMMENT_NOT_FOUND");
    }
    // Ticket state changes keep the optimistic version guard; plain thread posts do not.
    if (requestReply || (hasMedia && !lateFiles)) {
      if (args.expectedVersion === undefined) throw new Error("VERSION_CONFLICT");
      requireCurrentVersion(ticket, args.expectedVersion);
    }
    const intent = hasMedia ? requireOwnedUploadIntent(await ctx.db.get(args.uploadIntentId!), actor, args.uploadIntentSecret!) : null;
    const allMedia = intent && [...ticket.media, ...await acceptMedia(ctx, intent, media)];
    if (allMedia) validateFiles(allMedia);

    const author = { sessionId: ctx.session._id, ...actorFields(actor) };
    let doc = ticket;
    if (requestReply && doc.status !== "waiting") {
      await applyTicketChange(ctx, {
        doc, expectedVersion: doc.version, changes: { status: "waiting" }, action: "status_changed", author, now: Date.now(),
      });
      doc = (await ctx.db.get(doc._id))!;
    }
    if (intent && allMedia) {
      const now = Date.now(), before = doc.media.length;
      const label = doc.annotations.reduce((most, note) => Math.max(most, note.label), 0);
      const notes = (args.annotations ?? []).map((note, index) => {
        const record = createAnnotationRecord(allMedia.slice(before), note, label + index + 1, crypto.randomUUID(), now);
        return { ...record, mediaIndex: before + record.mediaIndex };
      });
      const { eventId } = await applyTicketChange(ctx, {
        doc, expectedVersion: doc.version, changes: { media: allMedia, ...(notes.length ? { annotations: [...doc.annotations, ...notes] } : {}) }, action: "media_attached", author, now,
      });
      for (const note of notes) await recordAnnotationEvent(ctx, {
        ticketEventId: eventId, ticketId: doc._id, annotationId: note.id, action: "created", after: note, createdAt: now, ...author,
      });
      await attachIntentAssets(ctx, intent, doc._id);
    }
    const answeredCustomerRequest = ticket.status === "waiting" && !requestReply
      && (ticket.latestReply?.answeredCustomerRequest === true
        || answers);
    // Thread activity has its own timestamp and leaves the Ticket version alone.
    const photos = more.length ? 0 : allMedia?.slice(ticket.media.length).filter(file => file.type.startsWith("image/")).length;
    const latestReply = {
      role: actor.role,
      at: Date.now(),
      excerpt: ticketExcerpt(more.at(-1) ?? body),
      ...(photos ? { photos } : {}),
      ...(link && !more.length ? { hasLink: true } : {}),
      ...(actor.customerId ? { from: actor.customerId, ...(ctx.session.method === "line" ? { inLine: true as const } : {}) } : {}),
      ...(answeredCustomerRequest ? { answeredCustomerRequest: true } : {}),
      awaitingCustomer: requestReply === true || (ticket.status === "waiting" && ticket.latestReply?.awaitingCustomer === true && !answers),
    };
    await ctx.db.patch(ticket._id, {
      ...(intent ? { replyMediaKeys: [...(ticket.replyMediaKeys ?? []), ...mediaKeys] } : {}),
      latestReply,
      customerQueueGroup: ticketCustomerQueueGroup({ ...doc, latestReply }),
      ...todayKeys({ ...doc, latestReply }),
    });
    const messageId = await ctx.db.insert("ticketMessages", {
      ticketId: args.id, role: actor.role, authorSessionId: ctx.session._id, customerId: actor.customerId, staffId: actor.staffId,
      body, requestId, inReplyTo: args.inReplyTo,
      ...(requestReply === undefined ? {} : { requestReply }),
      ...(answerVersion === undefined ? {} : { answerVersion }),
      ...(args.answerRequest === undefined ? {} : { answerRequest: args.answerRequest }),
      ...(expectsAnswer && !answers ? { late: true as const } : {}),
      ...(link ? { link } : {}),
      ...(evidence ? { evidence } : {}),
      ...(intent ? { mediaKeys, uploadIntentId: intent._id } : {}),
    });
    const ids = [messageId];
    for (const [index, text] of more.entries()) ids.push(await ctx.db.insert("ticketMessages", {
      ticketId: args.id, role: actor.role, authorSessionId: ctx.session._id, customerId: actor.customerId, staffId: actor.staffId,
      body: text, requestId: partId(index), ...(actor.role === "staff" ? { requestReply: false } : {}),
    }));
    // Each alert takes the place of the one before, so one stays. LINE needs every part, except of words that go with a
    // price: the first says that there is one, and the rest is read in the app only.
    if (actor.role === "staff") for (const id of priced ? ids.slice(0, 1) : ids) await recordCustomerAlert(ctx, doc, { kind: "reply", messageId: id });
    else await notifyStaffReply(ctx, doc, "reply");
    return messageId;
  },
});

/** A message of the team's that asks for nothing: the Ticket keeps its status, version and turn. */
async function fromTheTeam(ctx: MutationCtx, ticket: Doc<"tickets">,
  row: { authorSessionId: Id<"sessionAdmissions">; staffId?: Id<"staff">; body: string; requestId: string; link?: StoredLink }) {
  const waiting = ticket.status === "waiting" ? ticket.latestReply : undefined;
  const latestReply = {
    role: "staff" as const, at: Date.now(), excerpt: ticketExcerpt(row.body), ...(row.link ? { hasLink: true } : {}),
    ...(waiting?.answeredCustomerRequest ? { answeredCustomerRequest: true } : {}),
    awaitingCustomer: waiting?.awaitingCustomer === true,
  };
  await ctx.db.patch(ticket._id, { latestReply, customerQueueGroup: ticketCustomerQueueGroup({ ...ticket, latestReply }), ...todayKeys({ ...ticket, latestReply }) });
  return await ctx.db.insert("ticketMessages", { ticketId: ticket._id, role: "staff", requestReply: false, ...row });
}

/**
 * A message the team posts together with something else it does, such as sharing a
 * page. A Ticket that is done may get one. The caller has checked the request id.
 */
export async function postTeamMessage(ctx: MutationCtx & { actor: LiveActor; session: Doc<"sessionAdmissions"> }, ticket: Doc<"tickets">,
  { body, link, requestId }: { body: string; link: StoredLink; requestId: string }) {
  const messageId = await fromTheTeam(ctx, ticket, { authorSessionId: ctx.session._id, staffId: ctx.actor.staffId, body, requestId, link });
  await recordCustomerAlert(ctx, ticket, { kind: "reply", messageId });
  return messageId;
}

/**
 * What a colleague marked as Team wrote to the bot in a customer's chat. It is the team's reply in the app,
 * with no staff account on it: `authorSessionId` is their LINE session, which only says who it was. The chat
 * has read the words already, so they are no news for it.
 */
export async function postLineTeamMessage(ctx: MutationCtx, ticketId: Id<"tickets">,
  { body, requestId, authorSessionId }: { body: string; requestId: string; authorSessionId: Id<"sessionAdmissions"> }) {
  const ticket = await ctx.db.get(ticketId), text = body.trim();
  if (!ticket || !hasCustomer(ticket) || ticket.lifecycle !== "active") throw new Error("TICKET_UNAVAILABLE");
  if (!text || text.length > MAX_REPLY_LENGTH) throw new Error("INVALID_INPUT");
  const previous = await messageSentBy(ctx, ticketId, requestId);
  if (previous) return previous._id;
  if (ticket.status === "done") throw new Error("TICKET_RESOLVED");
  const messageId = await fromTheTeam(ctx, ticket, { authorSessionId, body: text, requestId: normalizeRequestId(requestId) });
  await recordCustomerAlert(ctx, ticket, { kind: "reply", messageId, inChat: true });
  return messageId;
}
