import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalJobAction } from "./functions";
import { createStorage, StorageConfigurationError, type Storage } from "./adapters/storage";
import { JOB_POLICY } from "./domain/media_jobs";

export const run = internalJobAction({
  name: "media_job_actions:run", args: { jobId: v.id("mediaJobs") },
  handler: async (ctx, args): Promise<void> => {
    const job = await ctx.runMutation(internal.retention.claim, args);
    if (!job) return;
    const fence = { jobId: job._id, attempt: job.attempt, leaseId: job.leaseId! };
    const keys = job.keys.filter(key => !job.completedKeys.includes(key));
    if (job.phase === "delete_media" && keys.length) {
      let storage: Storage;
      try { storage = createStorage(); }
      catch (error) {
        await ctx.runMutation(internal.retention.checkpoint, { ...fence, key: keys[0],
          outcome: error instanceof StorageConfigurationError ? "not_configured" : "unknown" });
        return;
      }
      const budget = new AbortController();
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        // One time budget covers every call. Only fenced checkpoints may advance ownership.
        const deadline = new Promise<"timeout">(resolve => {
          timer = setTimeout(() => { budget.abort(); resolve("timeout"); }, JOB_POLICY.actionBudgetMs);
        });
        for (const key of keys) {
          if (budget.signal.aborted) return;
          if (!await ctx.runQuery(internal.retention.mayStartProviderCall, fence) || budget.signal.aborted) return;
          const result = await Promise.race([storage.deleteFiles([key], budget.signal).catch(() => ({ outcome: "unknown" as const })), deadline]);
          const outcome = result === "timeout" ? "unknown" : result.outcome;
          if (!await ctx.runMutation(internal.retention.checkpoint, { ...fence, key, outcome })) return;
        }
      } finally { if (timer !== undefined) clearTimeout(timer); }
    }
    await ctx.runMutation(internal.retention.advance, fence);
  },
});
