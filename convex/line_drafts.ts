/**
 * The "Draft" button of the closing dialog. Nothing is sent by it: it hands three lines to the person
 * who closes, under the same connection and daily limit as the LINE reader. See docs/line-bots.md.
 */
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { draftClosingLines, lineChoiceModel, type DraftLines } from "./adapters/line_ai_provider";
import { assertStaffActor } from "./authz";
import { internalActorMutation, lineStaffAction, staffQuery } from "./functions";
import { draftable, draftFacts, keepDraft, plain, resultPage } from "./domain/line_draft";
import { lineAiReleaseEnabled, openLineAiKey, readLineAiConnection, reserveReading } from "./domain/line_ai_settings";
import { readableTicket, requireWritableTicket } from "./domain/operations";
import { readPageFile } from "./domain/page_files";
import { requireUsableProject } from "./domain/projects";
import { PAGE_SOURCE } from "../shared/ticket-pages";
import { pageWords } from "../shared/page-words";

const ticket = { ticketId: v.id("tickets") };
/** Drafting stops here, so that one person's presses cannot leave the bot without its readings for the day. */
const DRAFT_UNTIL = 30;

/** Whether the dialog shows the button: not for a Restricted Ticket, and not where no AI may be called. */
export const offered = staffQuery({
  name: "line_drafts:offered", args: ticket,
  handler: async (ctx, { ticketId }) => {
    const found = await readableTicket(ctx, ctx.actor, ticketId);
    return !!found && draftable(found) && await lineAiReleaseEnabled(ctx);
  },
});

type Begun = { no: "none" | "limit" } | {
  connection: Pick<Doc<"lineAiConnections">, "projectId" | "provider" | "keyCipher" | "enabled" | "choiceModel">;
  facts: Awaited<ReturnType<typeof draftFacts>>; folder?: string;
};

export const begin = internalActorMutation({
  name: "line_drafts:begin", args: ticket,
  handler: async (ctx, { ticketId }): Promise<Begun> => {
    assertStaffActor(ctx.actor);
    const found = await requireWritableTicket(ctx, ctx.actor, ticketId);
    await requireUsableProject(ctx, ctx.actor, found.projectId);
    if (!draftable(found) || !await lineAiReleaseEnabled(ctx)) return { no: "none" };
    const connection = await readLineAiConnection(ctx, found.projectId);
    if (!connection?.enabled || !connection.keyCipher || connection.answersError
      || !lineChoiceModel(connection.provider, connection.choiceModel)) return { no: "none" };
    if (!await reserveReading(ctx, found.projectId, DRAFT_UNTIL)) return { no: "limit" };
    const { projectId, provider, keyCipher, enabled, choiceModel } = connection;
    const folder = await resultPage(ctx, found);
    return { connection: { projectId, provider, keyCipher, enabled, choiceModel }, facts: await draftFacts(ctx, found), ...(folder ? { folder } : {}) };
  },
});

/** Kept only while the Ticket may still be drafted: it can have been restricted while the AI read. */
export const keep = internalActorMutation({
  name: "line_drafts:keep", args: { ...ticket, problem: v.string(), changed: v.string(), todo: v.string() },
  handler: async (ctx, { ticketId, ...lines }) => {
    assertStaffActor(ctx.actor);
    if (!draftable(await requireWritableTicket(ctx, ctx.actor, ticketId))) return false;
    await keepDraft(ctx, ticketId, lines);
    return true;
  },
});

/** A page that cannot be read is done without. */
async function resultWords(folder: string, language: "th" | "en") {
  try {
    const bytes = await readPageFile(folder, PAGE_SOURCE);
    return bytes ? plain(pageWords(new TextDecoder().decode(bytes), language), 4_000) : "";
  } catch { return ""; }
}

type Drafted = { state: "drafted"; lines: DraftLines } | { state: "none" | "limit" | "failed" };

export const draft = lineStaffAction({
  name: "line_drafts:draft", args: ticket,
  handler: async (ctx, { ticketId }): Promise<Drafted> => {
    const begun: Begun = await ctx.runMutation(internal.line_drafts.begin, { ticketId });
    if ("no" in begun) return { state: begun.no };
    const { connection, facts, folder } = begun;
    try {
      const result = folder ? await resultWords(folder, facts.language) : "";
      const lines = await draftClosingLines(
        { model: lineChoiceModel(connection.provider, connection.choiceModel)!, apiKey: await openLineAiKey(connection) }, { ...facts, result });
      return await ctx.runMutation(internal.line_drafts.keep, { ticketId: ticketId as Id<"tickets">, ...lines }) ? { state: "drafted", lines } : { state: "failed" };
    } catch {
      return { state: "failed" };
    }
  },
});
