/** Whether the page of a ready answer may go to a chat now. Asked when the answer is saved and again when it is sent. */
import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { outsideLine } from "../../shared/ticket-pages";
import { hasCustomer } from "../authz";
import { customerLink } from "./line_compose";
import { chatBelongs } from "./line_news";
import { chatOwner } from "./line_talk";
import { pageLink } from "./pages";

/** `gone`: taken back or deleted. `priced`: it shows a price. `closed`: not open to this chat's customer. */
export type PageWhy = "gone" | "priced" | "closed";

type Found = { why?: PageWhy; url?: string; title?: Doc<"ticketPages">["title"] };

/** Without a chat: whether it can be linked to at all. */
export async function answerPage(ctx: Pick<QueryCtx, "db">, projectId: Id<"projects">, pageId: Id<"ticketPages">, chat?: Doc<"lineChats">): Promise<Found> {
  const page = await ctx.db.get(pageId);
  if (!page || page.projectId !== projectId || !page.template || page.state !== "published") return { why: "gone" };
  const { title } = page, ticket = await ctx.db.get(page.ticketId);
  // Restricted and archived Tickets are never mentioned in a chat, so nothing of theirs goes there either.
  if (!ticket || ticket.lifecycle !== "active" || ticket.routingClassification?.restricted === true) return { why: "gone", title };
  if (page.priced) return { why: "priced", title };
  // Taken back to the team.
  if (page.audience === "staff") return { why: "gone", title };
  if (page.audience === "customer") {
    if (!hasCustomer(ticket)) return { why: "closed", title };
    // Everybody of the customer can open it. Until the chat has one, only its person can.
    if (chat && !(chatBelongs(chat, ticket) && (chat.businessId !== undefined || await chatOwner(ctx, chat)))) return { why: "closed", title };
    const link = customerLink(ticket, { page: page._id });
    return link ? { url: outsideLine(link), title } : { why: "gone", title };
  }
  const link = pageLink(page);
  return link ? { url: outsideLine(link), title } : { why: "gone", title };
}
