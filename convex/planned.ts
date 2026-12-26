/** The hourly reminders about planned days and quiet chats. What they do is in domain/planned.ts. */
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { remindDays, remindQuiet } from "./domain/planned";
import { internalJobMutation } from "./functions";

/** One page at a time, so it stays small however many there are. */
export const remind = internalJobMutation({
  name: "planned:remind", args: { quiet: v.optional(v.boolean()), cursor: v.optional(v.string()) },
  handler: async (ctx, { quiet, cursor }) => {
    const next = await (quiet ? remindQuiet : remindDays)(ctx, Date.now(), cursor ?? null);
    if (next) await ctx.scheduler.runAfter(0, internal.planned.remind, { quiet, cursor: next });
    else if (!quiet) await ctx.scheduler.runAfter(0, internal.planned.remind, { quiet: true });
  },
});
