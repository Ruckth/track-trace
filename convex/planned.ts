/** The hourly reminders about planned days, quiet chats and Tickets nobody took. What they do is in domain/planned.ts. */
import { v } from "convex/values";
import { internal } from "./_generated/api";
import { remindDays, remindQuiet, remindUntaken } from "./domain/planned";
import { internalJobMutation } from "./functions";

const steps = { days: remindDays, quiet: remindQuiet, untaken: remindUntaken };

/** One step after another, one page at a time, so it stays small however many there are. */
export const remind = internalJobMutation({
  name: "planned:remind", args: {
    step: v.optional(v.union(v.literal("quiet"), v.literal("untaken"))), cursor: v.optional(v.string()),
    /** When the first page was read. A cursor holds only for the same search, so every page searches from the same moment. */
    at: v.optional(v.number()),
  },
  handler: async (ctx, { step, cursor, at = Date.now() }) => {
    const next = await steps[step ?? "days"](ctx, at, cursor ?? null);
    const after = next ? step : step === undefined ? "quiet" as const : step === "quiet" ? "untaken" as const : null;
    if (after !== null) await ctx.scheduler.runAfter(0, internal.planned.remind, { step: after, ...(next ? { cursor: next, at } : {}) });
  },
});
