/** The words of "Can you still work?" for a Project, on its LINE page. */
import { v } from "convex/values";
import { staffMutation, staffQuery } from "./functions";
import { namesMoney } from "../shared/line-messages";
import { WORK_QUESTION_LIMIT } from "../shared/work-question";
import { lineProject } from "./domain/line";
import { workSettings } from "./domain/line_work";

export const get = staffQuery({
  name: "line_work:get", args: { projectId: v.id("projects") },
  handler: async (ctx, { projectId }) => {
    await lineProject(ctx, projectId);
    const saved = await workSettings(ctx, projectId);
    return { off: saved?.off ?? false, ...(saved?.en ? { en: saved.en } : {}), ...(saved?.th ? { th: saved.th } : {}) };
  },
});

/** Words left empty mean the usual ones. */
function words(value = "") {
  const text = value.trim();
  // No price goes into a LINE message.
  if (text.length > WORK_QUESTION_LIMIT || /[\r\n\u2028\u2029]/.test(text) || namesMoney(text)) throw new Error("INVALID_INPUT");
  return text || undefined;
}

export const save = staffMutation({
  name: "line_work:save", args: { projectId: v.id("projects"), off: v.boolean(), en: v.optional(v.string()), th: v.optional(v.string()) },
  handler: async (ctx, { projectId, off, en, th }) => {
    await lineProject(ctx, projectId);
    const saved = await workSettings(ctx, projectId);
    const fields = { projectId, off, en: words(en), th: words(th), updatedAt: Date.now(), updatedBy: ctx.actor.staffId };
    if (saved) await ctx.db.patch(saved._id, fields);
    else await ctx.db.insert("lineWorkQuestions", fields);
  },
});
