import { v } from "convex/values";
import { actorMutation, actorQuery, internalActorMutation, internalJobMutation, internalJobQuery, staffMutation } from "./functions";
import * as pages from "./domain/pages";
import * as sharing from "./domain/page_share";

export const listTicketPages = actorQuery({ name: "pages:listTicketPages", ...pages.listTicketPages });
export const newestPage = actorQuery({ name: "pages:newestPage", ...pages.newestPage });
export const revokeTicketPage = actorMutation({ name: "pages:revokeTicketPage", ...pages.revokeTicketPage });
/** Staff-only pages behind a step: a short-lived address for the signed-in staff member. */
export const openStaffPage = staffMutation({ name: "pages:openStaffPage", ...pages.openStaffPage });
/** A template page inside the app: a private address for the signed-in person. */
export const openPage = actorMutation({ name: "pages:openPage", ...pages.openPage });
/** Who may open a template page. Sharing it tells the customer once. */
export const sharePage = staffMutation({ name: "pages:sharePage", ...sharing.sharePage });
/** The page host for clients that publish through the HTTP route. */
export const publishTarget = actorQuery({ name: "pages:publishTarget", args: {}, handler: () => ({ siteUrl: pages.siteUrl() }) });

export const authorize = internalActorMutation({ name: "pages:authorize", ...pages.authorizePublish });
export const reserve = internalActorMutation({ name: "pages:reserve", ...pages.reservePage });
export const source = internalActorMutation({ name: "pages:source", ...pages.pageSource });
export const commit = internalActorMutation({ name: "pages:commit", ...pages.commitPage });
export const recordStored = internalJobMutation({
  name: "pages:recordStored", args: { pageId: v.id("ticketPages"), paths: v.array(v.string()) },
  handler: (ctx, args) => pages.recordStoredFiles(ctx, args.pageId, args.paths),
});
export const abandon = internalJobMutation({
  name: "pages:abandon", args: { pageId: v.id("ticketPages") },
  handler: (ctx, args) => pages.abandonPage(ctx, args.pageId),
});
export const view = internalJobQuery({ name: "pages:view", args: { key: v.string() }, handler: (ctx, args) => pages.pageView(ctx, args.key) });
export const clearable = internalJobQuery({ name: "pages:clearable", args: { pageId: v.id("ticketPages") }, handler: (ctx, args) => pages.clearablePage(ctx, args.pageId) });
export const cleared = internalJobMutation({ name: "pages:cleared", args: { pageId: v.id("ticketPages") }, handler: (ctx, args) => pages.finishClearing(ctx, args.pageId) });
export const expireStaging = internalJobMutation({ name: "pages:expireStaging", args: {}, handler: ctx => pages.expireStagingPages(ctx) });
export const reclaim = internalJobMutation({ name: "pages:reclaim", args: {}, handler: ctx => pages.reclaimPageStorage(ctx) });
