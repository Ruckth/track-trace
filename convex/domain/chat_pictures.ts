/**
 * The copies of pictures that anyone with the address can open, so that a LINE
 * group can show them (shared/chat-picture.ts, docs/line-bots.md). A copy opens
 * only while the choice behind it still stands, checked at every look. Removing
 * the file is a media job like any other.
 */
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { CHAT_PICTURES, chatFile, chatPicturePath } from "../../shared/chat-picture";
import type { ChatImage } from "../../shared/line-messages";
import { admittedLineProject } from "./line";
import { hasCustomer } from "../authz";
import { chatLink, chatMaySee, lineTalkEnabled, newsChat } from "./line_news";
import { mediaFilesHost, newMediaKey } from "./media_files";
import { createMediaJob } from "./media_jobs";

type Reader = Pick<QueryCtx, "db">;
type Copy = Doc<"chatPictures">;

/** A file on its way can still arrive for this long: no action runs longer. */
const WRITE_WINDOW_MS = 11 * 60_000;
/** A copy of a photo that no close came to use. */
export const UNUSED_COPY_MS = 24 * 60 * 60_000;

export const pageMayShow = (page: Doc<"ticketPages">) => page.state === "published" && !!page.template && !page.priced && !page.noPictures && page.audience !== "staff";
export const ticketMayShow = (ticket: Doc<"tickets">) => ticket.lifecycle === "active" && ticket.routingClassification?.restricted !== true;

/** The chat that hears of this Ticket's pages. Without a customer it hears the status only. */
export const pageChat = async (ctx: Reader, ticket: Doc<"tickets">) =>
  hasCustomer(ticket) && ticketMayShow(ticket) ? await newsChat(ctx, ticket) : null;

/** The close lines of a Ticket that carry this photo. */
export async function closingHas(ctx: Reader, ticketId: Id<"tickets">, mediaKey: string) {
  const rows = await ctx.db.query("ticketClosings").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).order("desc").take(50);
  return rows.some(row => row.pictures?.includes(mediaKey));
}

/** Whether somebody's choice still stands. Asked at every look, so a take-back works at once. */
async function stillChosen(ctx: QueryCtx | MutationCtx, copy: Copy) {
  const ticket = copy.ticketId && await ctx.db.get(copy.ticketId);
  if (!ticket || !ticketMayShow(ticket) || !await admittedLineProject(ctx, ticket.projectId)) return false;
  // The group can get another customer while the Ticket stays where it is.
  const link = await chatLink(ctx, ticket._id), chat = link && await ctx.db.get(link.chatId);
  if (!chat || !chatMaySee(chat, link, ticket)) return false;
  if (copy.pageId) {
    const page = await ctx.db.get(copy.pageId);
    return !!page && page.ticketId === ticket._id && pageMayShow(page);
  }
  return ticket.media.some(file => file.key === copy.mediaKey) && await closingHas(ctx, ticket._id, copy.mediaKey!);
}

/** The app shows a news picture too, so it needs no LINE. */
async function newsStillShown(ctx: QueryCtx, noticeId: Id<"lineNotices">) {
  const notice = await ctx.db.get(noticeId);
  return !!notice && notice.takenBackAt === undefined && !!await admittedLineProject(ctx, notice.projectId);
}

export async function mayOpenChatPicture(ctx: QueryCtx, name: string) {
  const copy = await ctx.db.query("chatPictures").withIndex("by_name", q => q.eq("name", name)).unique();
  if (copy?.state !== "ready") return false;
  if (copy.noticeId) return await newsStillShown(ctx, copy.noticeId);
  return await lineTalkEnabled(ctx) && await stillChosen(ctx, copy);
}

const inState = (ctx: Reader, state: "writing" | "ready") => ({
  page: (pageId: Id<"ticketPages">) => ctx.db.query("chatPictures").withIndex("by_page", q => q.eq("pageId", pageId).eq("state", state)).take(20),
  ticket: (ticketId: Id<"tickets">, limit: number) => ctx.db.query("chatPictures").withIndex("by_ticket", q => q.eq("ticketId", ticketId).eq("state", state)).take(limit),
});

export async function pageCopies(ctx: Reader, pageId: Id<"ticketPages">) {
  const rows = [...await inState(ctx, "ready").page(pageId), ...await inState(ctx, "writing").page(pageId)];
  return rows.sort((a, b) => a.order - b.order);
}

/** The newest copy of a photo that is stored or on its way. */
export async function photoCopy(ctx: Reader, ticketId: Id<"tickets">, mediaKey: string) {
  const rows = [...await inState(ctx, "ready").ticket(ticketId, 100), ...await inState(ctx, "writing").ticket(ticketId, 20)];
  return rows.find(row => row.mediaKey === mediaKey);
}

export async function reserveCopy(ctx: MutationCtx, input: Pick<Copy, "order" | "width" | "height">
  & Partial<Pick<Copy, "ticketId" | "pageId" | "mediaKey" | "thumb" | "expiresAt">>) {
  const name = newMediaKey(), now = Date.now();
  // A file that never arrives is cleared away too.
  await ctx.db.insert("chatPictures", { expiresAt: now + UNUSED_COPY_MS, ...input, name, state: "writing", createdAt: now });
  return name;
}

/** The file is stored. False when it was taken back meanwhile. */
export async function keepCopy(ctx: MutationCtx, name: string) {
  const copy = await ctx.db.query("chatPictures").withIndex("by_name", q => q.eq("name", name)).unique();
  if (copy?.state !== "writing") return false;
  // A page's pictures stay while the page does; a photo stays once a close uses it.
  // A news picture has no Ticket: the notice keeps it once it is written.
  const used = copy.pageId !== undefined || copy.ticketId !== undefined && await closingHas(ctx, copy.ticketId, copy.mediaKey!);
  await ctx.db.patch(copy._id, { state: "ready", ...(used ? { expiresAt: undefined } : {}) });
  return true;
}

/** Closes the addresses at once and queues the files for removal. Twice is fine. */
export async function takeBack(ctx: MutationCtx, copies: readonly Copy[]) {
  for (const copy of copies) {
    if (copy.state === "gone") continue;
    await ctx.db.patch(copy._id, { state: "gone", expiresAt: undefined, thumb: undefined });
    await createMediaJob(ctx, { kind: "chat_pictures", resourceScope: `chat:${copy.name}`, keys: [chatFile(copy.name)],
      // Something still on its way is waited out, so that it cannot arrive after its removal.
      ...(copy.state === "writing" ? { availableAt: copy.createdAt + WRITE_WINDOW_MS } : {}) });
  }
}

export async function takeBackCopy(ctx: MutationCtx, name: string) {
  const copy = await ctx.db.query("chatPictures").withIndex("by_name", q => q.eq("name", name)).unique();
  if (copy) await takeBack(ctx, [copy]);
}

export const takeBackPage = async (ctx: MutationCtx, pageId: Id<"ticketPages">) => await takeBack(ctx, await pageCopies(ctx, pageId));

/** A batch of a deleted Ticket's copies. True once none is left open. */
export async function takeBackTicket(ctx: MutationCtx, ticketId: Id<"tickets">, limit: number) {
  const rows = [...await inState(ctx, "ready").ticket(ticketId, limit), ...await inState(ctx, "writing").ticket(ticketId, limit)];
  await takeBack(ctx, rows);
  return rows.length < limit;
}

/** The file is removed, so its row goes. */
export async function forgetCopy(ctx: MutationCtx, name: string) {
  const copy = await ctx.db.query("chatPictures").withIndex("by_name", q => q.eq("name", name)).unique();
  if (copy?.state === "gone") await ctx.db.delete(copy._id);
}

/** Where the app shows a news picture. LINE takes the same address only when it is https. */
export function newsPictureUrl(name: string) {
  const host = mediaFilesHost()?.url;
  return host ? `${host}${chatPicturePath(name)}` : undefined;
}

export const copyNamed = (ctx: Reader, name: string) => ctx.db.query("chatPictures").withIndex("by_name", q => q.eq("name", name)).unique();

/** LINE shows a picture only from an https address. Without one, messages go without pictures. */
function openAddress() {
  const url = mediaFilesHost()?.url;
  return url?.startsWith("https://") ? url : null;
}

/** The stored copies as a message shows them. */
export function chatImages(copies: readonly Copy[]): ChatImage[] {
  const address = openAddress();
  if (!address) return [];
  return copies.filter(copy => copy.state === "ready").slice(0, CHAT_PICTURES)
    .map(({ name, width, height }) => ({ url: `${address}${chatPicturePath(name)}`, width, height }));
}

export const pageImages = async (ctx: Reader, pageId: Id<"ticketPages">) => chatImages(await pageCopies(ctx, pageId));

/** The ticked photos, in the order they were ticked. One that is not stored yet is left out. */
export async function photoImages(ctx: Reader, ticketId: Id<"tickets">, mediaKeys: readonly string[]) {
  const found = await Promise.all(mediaKeys.map(key => photoCopy(ctx, ticketId, key)));
  return chatImages(found.filter(copy => copy !== undefined));
}
