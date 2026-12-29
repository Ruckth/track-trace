/**
 * News in the customer's app (domain/news.ts). Staff write it with the news to
 * LINE groups (line_notices.ts); here the customer reads it.
 */
import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { customerMutation, customerQuery, staffQuery } from "./functions";
import { assertCustomerActor } from "./authz";
import { copyNamed, newsPictureUrl } from "./domain/chat_pictures";
import { inApp, NEWS_AUDIENCE, NEWS_DAYS, newsIsFor, seenBy } from "./domain/news";
import { findUsableProject, requireUsableProject } from "./domain/projects";
import { bangkokDay } from "../shared/planned-day";

/** How many pieces of news a person is given, and how many are looked through for them. */
const NEWS_LISTED = 50, NEWS_READ = 500;

/** The customers of a Project, for "chosen ones". */
export const customers = staffQuery({
  name: "news:customers", args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    await requireUsableProject(ctx, ctx.actor, projectId);
    const members = await ctx.db.query("projectMembers").withIndex("by_project", q => q.eq("projectId", projectId)).take(NEWS_AUDIENCE);
    const found = await Promise.all(members.map(row => ctx.db.get(row.customerId)));
    return found.flatMap(customer => customer?.status === "active" ? [{ customerId: customer._id, name: customer.displayName }] : [])
      .sort((a, b) => a.name.localeCompare(b.name));
  },
});

export const mine = customerQuery({
  name: "news:mine", args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    const customerId = assertCustomerActor(ctx.actor);
    if (!await findUsableProject(ctx, ctx.actor, projectId)) return [];
    const member = await ctx.db.query("projectMembers").withIndex("by_project", q => q.eq("projectId", projectId).eq("customerId", customerId)).unique();
    const now = Date.now(), today = bangkokDay(now);
    // News for others and news taken back are passed over before the count, so they push nothing of this person's out.
    const published: Doc<"lineNotices">[] = [];
    let read = 0;
    for await (const notice of ctx.db.query("lineNotices")
      .withIndex("by_app", q => q.eq("projectId", projectId).gt("appAt", now - NEWS_DAYS * 24 * 60 * 60_000)).order("desc")) {
      if (inApp(notice, now) && newsIsFor(notice, customerId)) published.push(notice);
      if (published.length === NEWS_LISTED || ++read === NEWS_READ) break;
    }
    return await Promise.all(published.map(async notice => {
      const copy = notice.picture ? await copyNamed(ctx, notice.picture) : null;
      const url = copy?.state === "ready" ? newsPictureUrl(copy.name) : undefined;
      // Somebody who came later is not interrupted by news whose day has passed. It stays in the list.
      const wasThere = member !== null && notice.appAt! >= member._creationTime || (notice.startsOn ?? 0) >= today;
      return {
        noticeId: notice._id, at: notice.appAt!, startsOn: notice.startsOn,
        title: { th: notice.titleTh, en: notice.titleEn }, text: { th: notice.textTh, en: notice.textEn },
        ...(notice.appEnd ? { ended: { th: notice.appEnd.th, en: notice.appEnd.en } } : {}),
        ...(url ? { picture: { url, width: copy!.width, height: copy!.height } } : {}),
        fresh: wasThere && !await seenBy(ctx, notice._id, customerId),
      };
    }));
  },
});

/** This person opened or closed it, so the line at the top leaves. */
export const seen = customerMutation({
  name: "news:seen", args: { noticeId: v.id("lineNotices") },
  handler: async (ctx, { noticeId }) => {
    const customerId = assertCustomerActor(ctx.actor);
    const notice = await ctx.db.get(noticeId), now = Date.now();
    if (!notice || !inApp(notice, now) || !newsIsFor(notice, customerId) || !await findUsableProject(ctx, ctx.actor, notice.projectId)) return;
    if (!await seenBy(ctx, noticeId, customerId)) await ctx.db.insert("newsSeen", { noticeId, customerId, at: now });
  },
});
