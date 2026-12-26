import { paginationOptsValidator } from "convex/server";
import { v, type Infer } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { actorFields } from "./authz";
import { closingValidator } from "./closing_schema";
import { lineProject } from "./domain/line";
import { chatLink, linkToChat } from "./domain/line_news";
import {
  assistantEnrollment, currentChatOwner, currentReplyDestination, linkedTicket, replyAttempts,
  replyFreshnessMs, replyHistoryMs, reviewReplyDefaults, validatedLineReply,
} from "./domain/line_ai_review";
import { lineAiReleaseEnabled, matchesLineAiAuthorization } from "./domain/line_ai_settings";
import { stepSummary } from "./domain/step_summary";
import { applyTicketChange, createTicketRecord } from "./domain/tickets";
import { staffMutation, staffQuery } from "./functions";
import { hashTicketRequest } from "./ticket_requests";
import { formatTicketNumber } from "../shared/ticket-numbers";
import { validateTicketText } from "../shared/ticket-state";

const project = { projectId: v.id("projects") };
const draftId = { draftId: v.id("lineAiDrafts") };
const replyId = { replyId: v.id("lineAiReplies") };

async function currentDraft(ctx: Pick<QueryCtx, "db">, draft: Doc<"lineAiDrafts">, now: number) {
  if (draft.state !== "review" || draft.expiresAt <= now) return null;
  const intake = await ctx.db.get(draft.intakeId);
  if (!intake || intake.projectId !== draft.projectId || intake.state !== "draft" || intake.expiresAt <= now) return null;
  const enrollment = await assistantEnrollment(ctx, { ...intake, connectionRevision: undefined });
  return enrollment && matchesLineAiAuthorization(enrollment.connection, draft) ? { ...enrollment, intake } : null;
}

async function replyReceipt(ctx: Pick<QueryCtx, "db">, row: Doc<"lineAiReplies">, now: number) {
  return {
    _id: row._id, draftId: row.draftId, number: row.ticketNumber,
    state: row.state, updatedAt: row.updatedAt,
    canRetry: (row.state === "unknown" || row.state === "limited") && !!row.text
      && row.attempt < replyAttempts && row.expiresAt > now && !!await currentReplyDestination(ctx, row),
  };
}

/** What closing the Ticket ends. `open` differs whenever that does, also when one question takes the place of another. */
async function openWork(ctx: QueryCtx | MutationCtx, ticket: Doc<"tickets">) {
  const steps = await stepSummary(ctx, ticket, "staff");
  const asks = ticket.openAsks ?? [];
  return {
    unanswered: asks.reduce((total, ask) => total + ask.questionCount, 0), stepsLeft: steps ? steps.total - steps.done : 0,
    open: [...asks.map(ask => ask.id), steps?.done, steps?.total].join(" "),
  };
}

const paginatedProject = { ...project, paginationOpts: paginationOptsValidator };
const emptyPage: { page: never[]; isDone: true; continueCursor: string } = { page: [], isDone: true, continueCursor: "" };

function boundedPage(options: Infer<typeof paginationOptsValidator>) {
  if (!Number.isInteger(options.numItems) || options.numItems < 1 || options.numItems > 50) throw new Error("INVALID_INPUT");
  return { ...options, maximumRowsRead: 50 };
}

export const list = staffQuery({
  name: "line_ai_reviews:list", args: paginatedProject,
  handler: async (ctx, { projectId, paginationOpts }) => {
    if (!await lineAiReleaseEnabled(ctx)) return emptyPage;
    await lineProject(ctx, projectId);
    const now = Date.now();
    const rows = await ctx.db.query("lineAiDrafts").withIndex("by_project_review_state",
      q => q.eq("projectId", projectId).eq("state", "review")).order("desc")
      .paginate(boundedPage(paginationOpts));
    const page = await Promise.all(rows.page.map(async draft => {
      const current = await currentDraft(ctx, draft, now);
      if (!current) return { _id: draft._id, state: "unavailable" as const };
      const { intake, bot, chat, project } = current;
      const suggested = draft.suggestion;
      const target = suggested.intent === "close" && await linkedTicket(ctx, chat, project, suggested.ticketNumber);
      return {
        _id: draft._id, state: "review" as const, warning: draft.warning, createdAt: draft.createdAt,
        chatName: chat.displayNameOverride ?? chat.name, kind: chat.kind, text: intake.text,
        suggestion: suggested, canCreate: chat.allowCreate,
        replies: reviewReplyDefaults(bot.locale, draft.warning === "LINE_AI_ATTACHMENT_UNAVAILABLE"),
        target: target ? {
          number: formatTicketNumber(target.ticketNumber, target.projectKey),
          title: target.title, version: target.version,
          ...await openWork(ctx, target),
        } : null,
      };
    }));
    return { ...rows, page };
  },
});

export const listReplies = staffQuery({
  name: "line_ai_reviews:listReplies", args: paginatedProject,
  handler: async (ctx, { projectId, paginationOpts }) => {
    if (!await lineAiReleaseEnabled(ctx)) return emptyPage;
    await lineProject(ctx, projectId);
    const rows = await ctx.db.query("lineAiReplies").withIndex("by_project", q => q.eq("projectId", projectId))
      .order("desc").paginate(boundedPage(paginationOpts));
    const now = Date.now();
    return { ...rows, page: await Promise.all(rows.page.map(row => replyReceipt(ctx, row, now))) };
  },
});

const decision = v.union(
  v.object({ type: v.literal("create"), title: v.string(), description: v.string(), reply: v.string() }),
  v.object({ type: v.literal("close"), ticketVersion: v.number(), reply: v.string(),
    /** The `open` work the approver saw. A new question or step can leave the version as it was. */
    seen: v.optional(v.string()),
    closing: v.optional(closingValidator) }),
  v.object({ type: v.literal("clarify"), reply: v.string() }),
);

async function approvalDigest(input: Infer<typeof decision>) {
  const { text: reply } = validatedLineReply(input.reply);
  const content = input.type === "create" ? validateTicketText(input.title, input.description)
    : input.type === "close" ? { ticketVersion: input.ticketVersion, ...(input.closing && { closing: input.closing }) } : {};
  const { inputDigest } = await hashTicketRequest(JSON.stringify({ type: input.type, ...content, reply }));
  return inputDigest;
}

export const approve = staffMutation({
  name: "line_ai_reviews:approve", args: { ...draftId, decision },
  handler: async (ctx, { draftId, decision }) => {
    const draft = await ctx.db.get(draftId);
    if (!draft) throw new Error("LINE_AI_DRAFT_UNAVAILABLE");
    await lineProject(ctx, draft.projectId);
    const now = Date.now();
    const decisionDigest = await approvalDigest(decision);
    const receipt = await ctx.db.query("lineAiReplies").withIndex("by_draft", q => q.eq("draftId", draftId)).unique();
    if (receipt) {
      if (receipt.decisionDigest !== decisionDigest) throw new Error("LINE_AI_APPROVAL_CONFLICT");
      return replyReceipt(ctx, receipt, now);
    }
    const current = await currentDraft(ctx, draft, now);
    if (!current) throw new Error("LINE_AI_DRAFT_UNAVAILABLE");
    const staffId = ctx.session.staffId;
    if (!staffId) throw new Error("NAMED_STAFF_REQUIRED");
    const { project, chat, bot, connection, intake } = current;
    const author = { ...actorFields(ctx.actor), sessionId: ctx.session._id, createdVia: "line" as const };

    let ticket: Doc<"tickets"> | undefined;
    if (decision.type === "create") {
      if (!chat.allowCreate) throw new Error("LINE_AI_CREATE_DISABLED");
      const text = validateTicketText(decision.title, decision.description);
      const ownerCustomerId = await currentChatOwner(ctx, chat);
      ticket = await createTicketRecord(ctx, {
        project, ...text, media: [],
        ownership: { origin: "staff", ...(ownerCustomerId && { ownerCustomerId }) },
        author, now,
      });
      await linkToChat(ctx, ticket, chat);
    } else if (decision.type === "close") {
      const target = draft.suggestion.intent === "close"
        ? await linkedTicket(ctx, chat, project, draft.suggestion.ticketNumber) : null;
      if (!target) throw new Error("LINE_AI_TICKET_NOT_LINKED");
      if (decision.seen !== undefined && decision.seen !== (await openWork(ctx, target)).open) throw new Error("VERSION_CONFLICT");
      await applyTicketChange(ctx, {
        doc: target, expectedVersion: decision.ticketVersion, changes: { status: "done" },
        action: "status_changed", author, now,
        ...(decision.closing ? { closing: { lines: decision.closing, by: "staff" as const } } : {}),
      });
      // The approved reply says so already.
      await ctx.db.patch((await chatLink(ctx, target._id))!._id, { told: "done" });
      ticket = target;
    }
    const { text, number } = validatedLineReply(decision.reply, ticket);
    const replyId = await ctx.db.insert("lineAiReplies", {
      draftId, projectId: project._id, botId: bot._id, chatId: chat._id,
      joinedAt: chat.joinedAt, chatRevision: chat.assistantRevision ?? 0, botRevision: bot.assistantRevision ?? 0,
      connectionRevision: connection.revision, authorizationRevision: connection.authorizationRevision,
      projectVisibilityVersion: project.inboxVisibilityVersion ?? 0,
      ...(ticket && { ticketId: ticket._id, ticketNumber: number, ticketVisibilityVersion: ticket.inboxVisibilityVersion ?? 0 }),
      authorStaffId: staffId, text, retryKey: crypto.randomUUID(), decisionDigest,
      state: "pending", attempt: 0, createdAt: now, updatedAt: now,
      expiresAt: now + replyFreshnessMs, eraseTextAt: now + replyFreshnessMs, deleteAt: now + replyHistoryMs,
    });
    await ctx.db.patch(draftId, { state: "acted" });
    await ctx.db.patch(intake._id, { state: "acted", text: "", files: [] });
    await ctx.scheduler.runAfter(0, internal.line_ai_delivery.send, { replyId });
    return replyReceipt(ctx, (await ctx.db.get(replyId))!, now);
  },
});

export const dismiss = staffMutation({
  name: "line_ai_reviews:dismiss", args: draftId,
  handler: async (ctx, { draftId }) => {
    const draft = await ctx.db.get(draftId);
    if (!draft) throw new Error("LINE_AI_DRAFT_UNAVAILABLE");
    await lineProject(ctx, draft.projectId);
    const current = await currentDraft(ctx, draft, Date.now());
    if (!current) throw new Error("LINE_AI_DRAFT_UNAVAILABLE");
    await ctx.db.patch(draftId, { state: "dismissed" });
    await ctx.db.patch(current.intake._id, { state: "ignored", text: "", files: [] });
  },
});

export const retryReply = staffMutation({
  name: "line_ai_reviews:retryReply", args: replyId,
  handler: async (ctx, { replyId }) => {
    const row = await ctx.db.get(replyId);
    const now = Date.now();
    if (!row || !(await replyReceipt(ctx, row, now)).canRetry) {
      throw new Error("LINE_AI_REPLY_UNAVAILABLE");
    }
    await ctx.db.patch(replyId, { state: "pending", updatedAt: now });
    await ctx.scheduler.runAfter(0, internal.line_ai_delivery.send, { replyId });
  },
});
