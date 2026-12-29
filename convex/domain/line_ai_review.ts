import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { formatTicketNumber, parseTicketReference } from "../../shared/ticket-numbers";
import { admittedLineProject, currentAssistantOptIn } from "./line";
import { lineAiReleaseEnabled, matchesLineAiAuthorization, readLineAiConnection } from "./line_ai_settings";
import { chatLink, chatMaySee } from "./line_news";

type DbContext = Pick<QueryCtx, "db">;
type Enrollment = Pick<Doc<"lineAiReplies">, "botId" | "chatId" | "projectId" | "joinedAt">
  & Partial<Pick<Doc<"lineAiReplies">, "chatRevision" | "botRevision" | "projectVisibilityVersion" | "connectionRevision">>;

export const replyFreshnessMs = 6 * 60 * 60_000;
export const replyHistoryMs = 7 * 24 * 60 * 60_000;
export const replyAttempts = 3;

// Signed lifecycle records become authoritative at accept, even if a metadata job
// has not run or has exhausted its retries. A leave wins a same-timestamp tie.
export async function currentLineLifecycle(ctx: DbContext, chat: Doc<"lineChats">) {
  const direct = chat.kind === "user";
  const latest = (type: "follow" | "unfollow" | "join" | "leave") =>
    ctx.db.query("lineInboundEvents").withIndex("by_chat_type_timestamp", q =>
      q.eq("botId", chat.botId).eq("lineChatId", chat.lineChatId).eq("type", type)
        .gte("timestamp", chat.lastEventAt)).order("desc").first();
  const [join, leave] = await Promise.all([
    latest(direct ? "follow" : "join"), latest(direct ? "unfollow" : "leave"),
  ]);
  return !leave && (!join || join.timestamp <= chat.joinedAt);
}

/** The same enrollment owns analysis, approval and outbound delivery. */
export async function assistantEnrollment(ctx: DbContext, scope: Enrollment) {
  if (!await lineAiReleaseEnabled(ctx)) return null;
  const [project, bot, chat, connection] = await Promise.all([
    admittedLineProject(ctx, scope.projectId),
    ctx.db.get(scope.botId),
    ctx.db.get(scope.chatId),
    readLineAiConnection(ctx, scope.projectId),
  ]);
  if (!project || !bot || bot.state !== "active" || bot.projectId !== project._id
    || !chat || chat.state !== "active" || chat.botId !== bot._id
    || chat.projectId !== project._id || chat.joinedAt !== scope.joinedAt || !connection?.enabled || !connection.keyCipher) return null;
  if (!currentAssistantOptIn(chat, bot.assistantRevision ?? 0, project.inboxVisibilityVersion ?? 0)) return null;
  // A Project switched to LINE capture has one writer: leased or drafted AI work can no longer settle.
  if (await ctx.db.query("lineCaptureProjects").withIndex("by_project", q => q.eq("projectId", project._id)).unique()) return null;
  if ((scope.chatRevision !== undefined && (chat.assistantRevision ?? 0) !== scope.chatRevision)
    || (scope.botRevision !== undefined && (bot.assistantRevision ?? 0) !== scope.botRevision)
    || (scope.projectVisibilityVersion !== undefined && (project.inboxVisibilityVersion ?? 0) !== scope.projectVisibilityVersion)
    || (scope.connectionRevision !== undefined && connection.revision !== scope.connectionRevision)) return null;
  if (!await currentLineLifecycle(ctx, chat)) return null;
  return { project, bot, chat, connection };
}

/**
 * The suggestion with what it is about, while staff may still act on it. Who owns the chat, and whether it
 * may create Tickets, can change meanwhile: approving reads both again.
 */
export async function currentSuggestion(ctx: DbContext, draft: Doc<"lineAiDrafts">, now: number) {
  if (draft.state !== "review" || draft.expiresAt <= now) return null;
  const intake = await ctx.db.get(draft.intakeId);
  if (!intake || intake.projectId !== draft.projectId || intake.state !== "draft" || intake.expiresAt <= now) return null;
  const enrollment = await assistantEnrollment(ctx, { ...intake, chatRevision: undefined, connectionRevision: undefined });
  // Switched off since, even if it is on again.
  if (!enrollment || draft.createdAt < (enrollment.chat.assistantEnabledAt ?? 0)
    || !matchesLineAiAuthorization(enrollment.connection, draft)) return null;
  return { ...enrollment, intake };
}

/** Whether any suggestion of the Project waits for staff. */
export async function suggestionWaits(ctx: DbContext, projectId: Id<"projects">) {
  const now = Date.now();
  const drafts = await ctx.db.query("lineAiDrafts").withIndex("by_project_review_state",
    q => q.eq("projectId", projectId).eq("state", "review").gt("expiresAt", now)).take(50);
  for (const draft of drafts) if (await currentSuggestion(ctx, draft, now)) return true;
  return false;
}

export async function currentReplyDestination(ctx: DbContext, row: Doc<"lineAiReplies">) {
  const enrollment = await assistantEnrollment(ctx, { ...row, connectionRevision: undefined });
  if (!enrollment || !matchesLineAiAuthorization(enrollment.connection, row)) return null;
  const author = await ctx.db.get(row.authorStaffId);
  if (author?.status !== "active") return null;
  if (row.ticketId) {
    // A reply can wait for hours. By now the Ticket may be another customer's, or Restricted.
    const ticket = await ctx.db.get(row.ticketId);
    if (!chatMaySee(enrollment.chat, await chatLink(ctx, row.ticketId), ticket)
      || (ticket.inboxVisibilityVersion ?? 0) !== row.ticketVisibilityVersion) return null;
  }
  return { to: enrollment.chat.lineChatId, tokenCipher: enrollment.bot.tokenCipher };
}

/** The open Ticket of this number, while the chat may still hear of it. A suggestion can be older than its last change of customer. */
export async function linkedTicket(
  ctx: DbContext, chat: Doc<"lineChats">, project: Doc<"projects">, reference: string | null,
) {
  const parsed = reference && parseTicketReference(reference);
  if (!parsed || parsed.projectKey !== project.key) return null;
  const link = await ctx.db.query("lineAiTicketLinks").withIndex("by_chat_ticket",
    q => q.eq("chatId", chat._id).eq("joinedAt", chat.joinedAt).eq("ticketNumber", parsed.ticketNumber)).unique();
  const ticket = link && await ctx.db.get(link.ticketId);
  return chatMaySee(chat, link, ticket) && ticket.status !== "done" ? ticket : null;
}

/** Who a Ticket is for that staff make from this chat. Somebody chosen for it who is no longer there has to be chosen anew. */
export async function chatTicketFor(ctx: DbContext, chat: Doc<"lineChats">): Promise<Pick<Doc<"tickets">, "businessId" | "ownerCustomerId">> {
  const business = chat.businessId === undefined ? {} : { businessId: chat.businessId };
  if (!chat.ownerCustomerId) return business;
  const [customer, membership] = await Promise.all([
    ctx.db.get(chat.ownerCustomerId),
    ctx.db.query("projectMembers").withIndex("by_project",
      q => q.eq("projectId", chat.projectId).eq("customerId", chat.ownerCustomerId!)).unique(),
  ]);
  if (customer?.status !== "active" || !membership || chat.businessId !== undefined && customer.businessId !== chat.businessId) throw new Error("LINE_OWNER_NOT_PROJECT_MEMBER");
  return { ...business, ownerCustomerId: customer._id };
}

export function validatedLineReply(input: string, ticket?: Doc<"tickets">) {
  const number = ticket && formatTicketNumber(ticket.ticketNumber, ticket.projectKey);
  const reply = input.trim();
  if (!reply) throw new Error("LINE_AI_REPLY_REQUIRED");
  const text = number
    ? reply.includes("{ticket}") ? reply.replace(/\{ticket\}/g, number) : `${reply}\n${number}`
    : reply;
  if (text.length > 2000) throw new Error("LINE_AI_REPLY_TOO_LONG");
  return { text, number };
}

export function reviewReplyDefaults(locale: "th" | "en", attachmentUnavailable: boolean) {
  if (locale === "th") return {
    create: "เปิด Ticket {ticket} แล้ว ทีมงานจะติดตามทางแชตนี้",
    close: "ปิด Ticket {ticket} แล้ว ขอบคุณที่ยืนยันผล",
    clarify: attachmentUnavailable ? "รบกวนส่งไฟล์แนบอีกครั้งได้ไหม" : "รบกวนบอกรายละเอียดเพิ่มเติมได้ไหม",
  };
  return {
    create: "We opened Ticket {ticket}. Our team will follow up here.",
    close: "We marked Ticket {ticket} done. Thanks for confirming.",
    clarify: attachmentUnavailable ? "Could you send the attachment again?" : "Could you share a little more detail?",
  };
}
