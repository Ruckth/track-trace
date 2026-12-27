/**
 * The open pictures for LINE groups (docs/line-bots.md): who may look, the copies
 * of a shared page's pictures and of ticked photos, and what staff see before a
 * page goes out. The rules are in domain/chat_pictures.ts.
 */
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import type { ActionCtx, QueryCtx } from "./_generated/server";
import { internalActorMutation, internalJobMutation, internalJobQuery, lineStaffAction, staffMutation, staffQuery } from "./functions";
import { assertStaffActor } from "./authz";
import { legacyMediaEnabled, requireLegacyAccess } from "./pilot_access";
import { chatName } from "../shared/line-chat-name";
import { askQuestions, ticketAsks } from "./domain/ask_hooks";
import { keepCopy, mayOpenChatPicture, pageChat, pageCopies, photoCopy, reserveCopy, takeBack, takeBackCopy, ticketMayShow, UNUSED_COPY_MS } from "./domain/chat_pictures";
import { newsChat } from "./domain/line_news";
import { mediaFilesHost, storeChatFile, withAddresses } from "./domain/media_files";
import { readableTicket, requireWritableTicket } from "./domain/operations";
import { requireUsableProject } from "./domain/projects";
import { CHAT_PICTURE_BYTES, CHAT_PICTURE_SIDE, CHAT_PICTURES } from "../shared/chat-picture";
import { PAGE_START, PAGE_START_YES } from "../shared/page-questions";
import { assertPreparedRaster } from "../shared/raster-structure";
import { retentionHeld } from "../shared/pilot-settings";
import { checkRequest } from "../shared/signing";

export const mayOpen = internalJobQuery({
  name: "chat_pictures:mayOpen", args: { name: v.string() },
  handler: (ctx, { name }) => mayOpenChatPicture(ctx, name),
});

/** `GET /v1/chat-pictures/{name}`: only the app Worker asks. */
export async function answerChatPictureView(ctx: ActionCtx, request: Request) {
  const answer = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });
  const host = mediaFilesHost();
  if (!host || !await checkRequest(host.secret, request)) return answer(403);
  const [, , , name = "", ...rest] = new URL(request.url).pathname.split("/");
  return answer(!rest.length && /^[0-9a-f]{32}$/.test(name) && await ctx.runQuery(internal.chat_pictures.mayOpen, { name }) ? 200 : 404);
}

/** Questions go out as a message of their own, without pictures. */
const asksSomething = async (ctx: Pick<QueryCtx, "db">, page: Doc<"ticketPages">) => (await ticketAsks(ctx, page.ticketId)).some(ask => ask.pageId === page._id);

// ---------------------------------------------------------------------------
// The pictures of a shared page

/** Which pictures of a page still need a copy. Nothing without a chat that reads along. */
export const pagePlan = internalJobQuery({
  name: "chat_pictures:pagePlan", args: { pageId: v.id("ticketPages") },
  handler: async (ctx, { pageId }) => {
    const page = await ctx.db.get(pageId), ticket = page && await ctx.db.get(page.ticketId);
    // A new page is still staff only: its copies stay closed until it is shared.
    if (!page || !ticket || page.state !== "published" || !page.template || page.priced || page.noPictures || !page.pictures?.length) return null;
    if (!mediaFilesHost() || !await pageChat(ctx, ticket) || await asksSomething(ctx, page)) return null;
    const have = new Set((await pageCopies(ctx, pageId)).map(copy => copy.order));
    const missing = page.pictures.slice(0, CHAT_PICTURES).flatMap((path, order) => have.has(order) ? [] : [{ path, order }]);
    return missing.length ? { folder: page.folder, missing } : null;
  },
});

export const reservePageCopy = internalJobMutation({
  name: "chat_pictures:reservePageCopy",
  args: { pageId: v.id("ticketPages"), folder: v.string(), order: v.number(), width: v.number(), height: v.number(), thumb: v.string() },
  handler: async (ctx, { pageId, folder, ...picture }) => {
    const page = await ctx.db.get(pageId);
    const ticket = page && await ctx.db.get(page.ticketId);
    // Taken back, replaced, made a price or restricted while the copy was being made.
    if (!page || !ticket || page.folder !== folder || page.state !== "published" || page.priced || page.noPictures || !await pageChat(ctx, ticket)) return null;
    if ((await pageCopies(ctx, pageId)).some(copy => copy.order === picture.order)) return null;
    return await reserveCopy(ctx, { ticketId: page.ticketId, pageId, ...picture });
  },
});

export const keep = internalJobMutation({ name: "chat_pictures:keep", args: { name: v.string() }, handler: (ctx, { name }) => keepCopy(ctx, name) });
export const drop = internalJobMutation({ name: "chat_pictures:drop", args: { name: v.string() }, handler: (ctx, { name }) => takeBackCopy(ctx, name) });

async function sharedPage(ctx: QueryCtx, ticket: Doc<"tickets">, pageId: string) {
  const id = ctx.db.normalizeId("ticketPages", pageId), page = id && await ctx.db.get(id);
  return page?.ticketId === ticket._id && page.template && page.state === "published" ? page : null;
}

/** What the chat of this Ticket would read of a page once it is shared. Null: nothing. */
async function pageNewsFor(ctx: QueryCtx, ticket: Doc<"tickets">, page: Doc<"ticketPages">) {
  const talking = await pageChat(ctx, ticket);
  if (!talking) return null;
  const chat = { chat: chatName(talking.chat), ...(talking.chat.kind === "user" ? { person: true as const } : {}) };
  const ask = (await ticketAsks(ctx, ticket._id)).find(item => item.pageId === page._id);
  if (page.priced) {
    // "Price accepted" needs the question that says which answer is a yes.
    const accepts = !!ask && (await askQuestions(ctx, ask._id)).some(question => question.id === PAGE_START && question.options.some(option => option.id === PAGE_START_YES));
    return { ...chat, kind: "price" as const, accepts };
  }
  if (ask) return { ...chat, kind: "questions" as const };
  const copies = await pageCopies(ctx, page._id);
  return { ...chat, kind: "page" as const, pictures: Math.min(page.pictures?.length ?? 0, CHAT_PICTURES),
    thumbs: copies.flatMap(copy => copy.state === "ready" && copy.thumb ? [copy.thumb] : []) };
}

/** For what `page publish` prints. */
export const publishedNews = internalJobQuery({
  name: "chat_pictures:publishedNews", args: { pageId: v.id("ticketPages") },
  handler: async (ctx, { pageId }) => {
    const page = await ctx.db.get(pageId), ticket = page && await ctx.db.get(page.ticketId);
    const news = page && ticket && await pageNewsFor(ctx, ticket, page);
    if (!news) return null;
    return news.kind === "page" ? { kind: news.kind, chat: news.chat, pictures: news.thumbs.length }
      : news.kind === "price" ? { kind: news.kind, chat: news.chat, accepts: news.accepts } : { kind: news.kind, chat: news.chat };
  },
});

/** What the LINE chat would read when this page is shared, for the share dialog. Null: nothing. */
export const forPage = staffQuery({
  name: "chat_pictures:forPage", args: { ticketId: v.id("tickets"), pageId: v.id("ticketPages") },
  handler: async (ctx, args) => {
    await requireLegacyAccess(ctx);
    const ticket = await readableTicket(ctx, ctx.actor, args.ticketId), page = ticket && await sharedPage(ctx, ticket, args.pageId);
    return ticket && page ? await pageNewsFor(ctx, ticket, page) : null;
  },
});

/** A page published before a chat read along has no copies yet. The share dialog asks for them. */
export const preparePage = staffMutation({
  name: "chat_pictures:preparePage", args: { ticketId: v.id("tickets"), pageId: v.id("ticketPages") },
  handler: async (ctx, args) => {
    await requireLegacyAccess(ctx);
    const ticket = await requireWritableTicket(ctx, ctx.actor, args.ticketId);
    await requireUsableProject(ctx, ctx.actor, ticket.projectId);
    const page = await sharedPage(ctx, ticket, args.pageId);
    // Only before it goes out: a page shared without pictures stays without them.
    if (page?.audience !== "staff") return null;
    // Opened again after "without pictures": the choice is made anew.
    if (page.noPictures) await ctx.db.patch(page._id, { noPictures: undefined });
    await ctx.scheduler.runAfter(0, internal.chat_picture_actions.copyPage, { pageId: page._id });
    return null;
  },
});

// ---------------------------------------------------------------------------
// A ticked photo

/** The Ticket's own photos, when a LINE chat reads along and could see some with the closing lines. */
export const photos = staffQuery({
  name: "chat_pictures:photos", args: { ticketId: v.id("tickets") },
  handler: async (ctx, { ticketId }) => {
    await requireLegacyAccess(ctx);
    const ticket = await readableTicket(ctx, ctx.actor, ticketId);
    if (!ticket || !ticketMayShow(ticket) || !legacyMediaEnabled() || !mediaFilesHost() || !await newsChat(ctx, ticket)) return [];
    const images = ticket.media.filter(file => file.type.startsWith("image/"));
    return (await withAddresses(images, ctx.session._id, ticket._id)).map(({ key, name, url }) => ({ key, name, url }));
  },
});

export const reservePhoto = internalActorMutation({
  name: "chat_pictures:reservePhoto", args: { ticketId: v.id("tickets"), mediaKey: v.string(), width: v.number(), height: v.number() },
  handler: async (ctx, { ticketId, mediaKey, width, height }) => {
    assertStaffActor(ctx.actor);
    await requireLegacyAccess(ctx);
    const ticket = await requireWritableTicket(ctx, ctx.actor, ticketId);
    await requireUsableProject(ctx, ctx.actor, ticket.projectId);
    if (!ticket.media.some(file => file.key === mediaKey && file.type.startsWith("image/"))) throw new Error("INVALID_INPUT");
    if (!ticketMayShow(ticket) || !await newsChat(ctx, ticket)) return null;
    const old = await photoCopy(ctx, ticket._id, mediaKey);
    // Stored already, or on its way from a moment ago.
    if (old && (old.state === "ready" || old.createdAt > Date.now() - 60_000)) return null;
    if (old) await takeBack(ctx, [old]);
    return await reserveCopy(ctx, { ticketId: ticket._id, mediaKey, order: 0, width, height, expiresAt: Date.now() + UNUSED_COPY_MS });
  },
});

/**
 * The copy this browser made of a ticked photo: a new JPEG, at most 1024 px and
 * 1 MB, without camera notes. Checked again here and by the Worker.
 */
export const addPhoto = lineStaffAction({
  name: "chat_pictures:addPhoto", args: { ticketId: v.id("tickets"), mediaKey: v.string(), bytes: v.bytes() },
  handler: async (ctx, { ticketId, mediaKey, bytes }): Promise<boolean> => {
    // True: the copy is there, or no chat needs one. False: it is not stored.
    let picture;
    try { picture = assertPreparedRaster(new Uint8Array(bytes)); } catch { throw new Error("INVALID_INPUT"); }
    const { type, width, height } = picture;
    if (type !== "image/jpeg" || bytes.byteLength > CHAT_PICTURE_BYTES || Math.max(width, height) > CHAT_PICTURE_SIDE) throw new Error("INVALID_INPUT");
    const name = await ctx.runMutation(internal.chat_pictures.reservePhoto, { ticketId, mediaKey, width, height });
    if (!name) return true;
    try {
      await storeChatFile(name, new Uint8Array(bytes));
    } catch (error) {
      console.error({ code: "CHAT_PICTURE_NOT_STORED", errorClass: error instanceof Error ? error.constructor.name : typeof error });
      await ctx.runMutation(internal.chat_pictures.drop, { name });
      return false;
    }
    return await ctx.runMutation(internal.chat_pictures.keep, { name });
  },
});

/** Removes what nothing came to use: a photo ticked and never sent, a file that never arrived. */
export const expire = internalJobMutation({
  name: "chat_pictures:expire", args: {},
  handler: async ctx => {
    if (retentionHeld(process.env)) return 0;
    const rows = await ctx.db.query("chatPictures").withIndex("by_expires", q => q.gt("expiresAt", 0).lte("expiresAt", Date.now())).take(25);
    await takeBack(ctx, rows);
    return rows.length;
  },
});
