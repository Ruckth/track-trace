import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { internalJobMutation, internalJobQuery, actorQuery, staffQuery, ownerMutation } from "./functions";
import { JOB_POLICY, SWEEP_LIMIT, AUDIT_BATCH, ARCHIVE_RETENTION_MS, createMediaJob, currentAttempt, logSettlement, patchMediaJob, emptyJobCounts } from "./domain/media_jobs";
import { MAX_MEDIA_FILES } from "../shared/media-policy";
import { reserveIntentAssets, requireOwnedUploadIntent } from "./domain/media";
import { mediaFilesHost } from "./domain/media_files";
import { tombstoneTicketRequests } from "./domain/requests";
import { retireTicketPages } from "./domain/pages";
import { forgetCopy, takeBackTicket } from "./domain/chat_pictures";
import { CHAT_FILE } from "../shared/chat-picture";
import { settlePurgedTicket } from "./domain/shop_rewards";
import { dropEmptyShared } from "./domain/same_count";
import { forgetInReports } from "./domain/customer_reports";
import { hasLegacyAccess, mediaCleanupEnabled, activeDeploymentProject, requireLegacyAccess } from "./pilot_access";

const ASK_CONTENT_BATCH = 10;
const fenceArgs = { jobId: v.id("mediaJobs"), attempt: v.number(), leaseId: v.string() };

async function failJob(ctx: MutationCtx, job: Doc<"mediaJobs">, lastOutcome: "ownership_conflict" | "exhausted") {
  await patchMediaJob(ctx, job, { state: "failed", leaseId: undefined, leaseExpiresAt: undefined,
    ...(lastOutcome === "ownership_conflict" ? { lastOutcome } : {}), updatedAt: Date.now() });
  logSettlement(job, lastOutcome);
  return null;
}

async function purgeAssets(ctx: MutationCtx, ticket: Doc<"tickets">) {
  const assets = await ctx.db.query("mediaAssets").withIndex("by_ticket", q => q.eq("ticketId", ticket._id)).take(MAX_MEDIA_FILES + 1);
  return assets.length === ticket.media.length && ticket.media.every(file => assets.some(asset =>
    asset.key === file.key && asset.lifecycle === "attached" && !asset.jobId)) ? assets : null;
}

export const progress = actorQuery({
  name: "retention:progress",
  args: { intentId: v.id("uploadIntents"), secret: v.string(), jobId: v.id("mediaJobs") },
  handler: async (ctx, args) => {
    await requireLegacyAccess(ctx);
    requireOwnedUploadIntent(await ctx.db.get(args.intentId), ctx.actor, args.secret);
    const job = await ctx.db.get(args.jobId);
    if (!job || job.intentId !== args.intentId) throw new Error("UPLOAD_INTENT_NOT_FOUND");
    return { jobId: job._id, state: job.state, attempt: job.attempt, maxAttempts: job.maxAttempts, phase: job.phase,
      completedCount: job.completedKeys.length, totalCount: job.keys.length, lastOutcome: job.lastOutcome };
  },
});

export const claim = internalJobMutation({
  name: "retention:claim", args: { jobId: v.id("mediaJobs") },
  handler: async (ctx, args): Promise<Doc<"mediaJobs"> | null> => {
    if (!await hasLegacyAccess(ctx)) return null;
    const job = await ctx.db.get(args.jobId);
    if (!job) return null;
    const now = Date.now();
    if (job.state === "pending" ? job.availableAt > now : job.state !== "running" || (job.leaseExpiresAt ?? 0) > now) return null;
    if (process.env.MEDIA_CLEANUP_ENABLED !== "true") {
      if (job.state === "running") logSettlement(job, "cleanup_disabled");
      await patchMediaJob(ctx, job, { state: "pending", availableAt: now + JOB_POLICY.backoffMs,
        leaseId: undefined, leaseExpiresAt: undefined, updatedAt: now });
      return null;
    }
    const needsProvider = job.phase === "delete_media" && job.completedKeys.length < job.keys.length;
    if (needsProvider && job.attempt >= job.maxAttempts) return await failJob(ctx, job, "exhausted");
    if (job.state === "running") logSettlement(job, "lease_expired");
    // Only provider work spends attempts. A new lease ID still fences database recovery.
    const attempt = job.attempt + (needsProvider ? 1 : 0);
    const leaseId = crypto.randomUUID();
    const leaseExpiresAt = now + JOB_POLICY.leaseMs;
    await patchMediaJob(ctx, job, { state: "running", attempt, leaseId, leaseStartedAt: now, leaseExpiresAt, updatedAt: now });
    // An open picture for a LINE group is nobody's media: its name is all there is to it.
    for (const key of job.keys) {
      if (job.kind === "chat_pictures") {
        if (!CHAT_FILE.test(key)) return await failJob(ctx, (await ctx.db.get(job._id))!, "ownership_conflict");
        continue;
      }
      const asset = await ctx.db.query("mediaAssets").withIndex("by_key", q => q.eq("key", key)).unique();
      if (!asset || asset.jobId !== job._id || (asset.lifecycle !== "deleting" && asset.lifecycle !== "deleted")) {
        return await failJob(ctx, (await ctx.db.get(job._id))!, "ownership_conflict");
      }
    }
    return { ...job, state: "running", attempt, leaseId, leaseExpiresAt };
  },
});

export const mayStartProviderCall = internalJobQuery({
  name: "retention:mayStartProviderCall", args: fenceArgs,
  handler: async (ctx, args) => {
    if (!await mediaCleanupEnabled(ctx)) return false;
    const job = await ctx.db.get(args.jobId);
    return Boolean(job && currentAttempt(job, args));
  },
});

export const checkpoint = internalJobMutation({
  name: "retention:checkpoint", args: { ...fenceArgs, key: v.string(), outcome: v.union(
    v.literal("deleted"), v.literal("absent_verified"), v.literal("failed_retryable"), v.literal("failed_permanent"),
    v.literal("unknown"), v.literal("not_configured")) },
  handler: async (ctx, args) => {
    if (!await hasLegacyAccess(ctx)) return false;
    const job = await ctx.db.get(args.jobId);
    if (!job || !currentAttempt(job, args) || job.phase !== "delete_media" || !job.keys.includes(args.key)) return false;
    if (job.completedKeys.includes(args.key)) return true;
    const now = Date.now();
    if (args.outcome === "deleted" || args.outcome === "absent_verified") {
      if (job.kind === "chat_pictures") await forgetCopy(ctx, args.key.slice("chat/".length));
      else {
        const asset = await ctx.db.query("mediaAssets").withIndex("by_key", q => q.eq("key", args.key)).unique();
        if (!asset || asset.jobId !== job._id || asset.lifecycle !== "deleting") {
          await failJob(ctx, job, "ownership_conflict");
          return false;
        }
        await ctx.db.patch(asset._id, { lifecycle: "deleted", updatedAt: now });
      }
      await patchMediaJob(ctx, job, { completedKeys: [...job.completedKeys, args.key], lastOutcome: args.outcome, updatedAt: now });
      return true;
    }
    const attempt = args.outcome === "not_configured" ? job.attempt - 1 : job.attempt;
    const permanent = args.outcome === "failed_permanent";
    const availableAt = now + Math.min(JOB_POLICY.maxBackoffMs, JOB_POLICY.backoffMs * 2 ** Math.max(0, attempt - 1));
    const exhausted = attempt >= job.maxAttempts;
    const state = permanent || exhausted ? "failed" : "pending";
    await patchMediaJob(ctx, job, { state, attempt, availableAt, lastOutcome: args.outcome, leaseId: undefined, leaseExpiresAt: undefined, updatedAt: now });
    logSettlement(job, exhausted ? "exhausted" : args.outcome);
    if (state === "pending" && process.env.MEDIA_CLEANUP_ENABLED === "true") await ctx.scheduler.runAfter(availableAt - now, internal.media_job_actions.run, { jobId: job._id });
    return false;
  },
});

export const advance = internalJobMutation({
  name: "retention:advance", args: fenceArgs,
  handler: async (ctx, args) => {
    if (!await hasLegacyAccess(ctx)) return false;
    const job = await ctx.db.get(args.jobId);
    if (!job || !currentAttempt(job, args)) return false;
    const now = Date.now();
    let phase = job.phase;
    if (phase === "delete_media") {
      if (job.completedKeys.length !== job.keys.length) return false;
      phase = job.kind === "ticket_purge" ? "delete_ticket" : "complete";
    } else if (phase === "delete_ticket") {
      if (!job.ticketId) { await failJob(ctx, job, "ownership_conflict"); return false; }
      const ticket = await ctx.db.get(job.ticketId);
      if (!ticket || ticket.lifecycle !== "purging") { await failJob(ctx, job, "ownership_conflict"); return false; }
      for (const key of job.keys) {
        const asset = await ctx.db.query("mediaAssets").withIndex("by_key", q => q.eq("key", key)).unique();
        if (!asset || asset.jobId !== job._id || asset.lifecycle !== "deleted") { await failJob(ctx, job, "ownership_conflict"); return false; }
      }
      await tombstoneTicketRequests(ctx, ticket._id);
      const lineLink = await ctx.db.query("lineAiTicketLinks").withIndex("by_ticket", q => q.eq("ticketId", ticket._id)).unique();
      if (lineLink) await ctx.db.delete(lineLink._id);
      await settlePurgedTicket(ctx, ticket._id);
      await forgetInReports(ctx, ticket);
      await ctx.db.delete(ticket._id);
      if (ticket.sharedId) await dropEmptyShared(ctx, ticket.sharedId);
      phase = "delete_events";
    } else if (phase === "delete_events") {
      const { ticketId } = job;
      if (job.kind !== "ticket_purge" || !ticketId) { await failJob(ctx, job, "ownership_conflict"); return false; }
      const events = await ctx.db.query("ticketEvents").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(AUDIT_BATCH);
      const annotations = await ctx.db.query("annotationEvents").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(AUDIT_BATCH);
      const messages = await ctx.db.query("ticketMessages").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(AUDIT_BATCH);
      const assignments = await ctx.db.query("ticketAssignmentEvents").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(AUDIT_BATCH);
      const suggestions = await ctx.db.query("ticketRoutingSuggestions").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(AUDIT_BATCH);
      const customerInbox = await ctx.db.query("customerInbox").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(AUDIT_BATCH);
      const staffInbox = await ctx.db.query("staffInbox").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(AUDIT_BATCH);
      const lineReplies = await ctx.db.query("lineAiReplies").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(AUDIT_BATCH);
      const lineNews = await ctx.db.query("lineNews").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(AUDIT_BATCH);
      const closings = await ctx.db.query("ticketClosings").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(AUDIT_BATCH);
      const versionFixes = await ctx.db.query("versionFixes").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(AUDIT_BATCH);
      const lineSent = await ctx.db.query("lineSent").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(AUDIT_BATCH);
      const lineReopens = await ctx.db.query("lineReopens").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(AUDIT_BATCH);
      const lineQuestions = await ctx.db.query("lineQuestions").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(AUDIT_BATCH);
      const agreements = await ctx.db.query("ticketAgreements").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(AUDIT_BATCH);
      const stepPlans = await ctx.db.query("ticketStepPlans").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(AUDIT_BATCH);
      const stepParts = await ctx.db.query("ticketParts").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(AUDIT_BATCH);
      const stepEvents = await ctx.db.query("ticketStepEvents").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(AUDIT_BATCH);
      const stepLinks = await ctx.db.query("ticketStepLinks").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(AUDIT_BATCH);
      const pageViews = await ctx.db.query("ticketPageViews").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(AUDIT_BATCH);
      const suggestionRequests = await ctx.db.query("ticketRoutingSuggestionRequests").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(AUDIT_BATCH);
      const asks = await ctx.db.query("customerAsks").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(AUDIT_BATCH);
      // Question sets can each be large, so they and their answers go in smaller batches.
      const questionSets = await ctx.db.query("questionSets").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(ASK_CONTENT_BATCH);
      const questionAnswers = await ctx.db.query("questionAnswers").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(ASK_CONTENT_BATCH);
      const lineFileCopies = await ctx.db.query("lineFileCopies").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(AUDIT_BATCH);
      const lineClosingDrafts = await ctx.db.query("lineClosingDrafts").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(AUDIT_BATCH);
      const lineWorkAsks = await ctx.db.query("lineWorkAsks").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(AUDIT_BATCH);
      const notes = await ctx.db.query("ticketNotes").withIndex("by_ticket", q => q.eq("ticketId", ticketId)).take(AUDIT_BATCH);
      const batches = [notes, events, annotations, messages, assignments, suggestions, customerInbox, staffInbox, lineReplies, lineNews, lineSent, lineReopens, lineQuestions, agreements, closings, versionFixes, stepPlans, stepParts, stepLinks, stepEvents, pageViews, asks, lineFileCopies, lineWorkAsks, lineClosingDrafts];
      for (const row of [...questionSets, ...questionAnswers]) await ctx.db.delete(row._id);
      for (const row of batches.flat()) await ctx.db.delete(row._id);
      // Keep caller-scoped request IDs reserved while clearing every result and Ticket reference.
      // Replacing the row also removes it from the next Ticket-scoped batch.
      for (const { _id, source, caller, requestId, inputDigest } of suggestionRequests) {
        await ctx.db.replace(_id, { source, caller, requestId, inputDigest, outcome: "unavailable" });
      }
      // Hosted pages stop serving with the Ticket row; their blobs join the gated reclaim sweep.
      const pagesRetired = await retireTicketPages(ctx, ticketId);
      // Open copies closed when the Ticket left; here their files join the queue.
      const copiesTaken = await takeBackTicket(ctx, ticketId, AUDIT_BATCH);
      if (pagesRetired && copiesTaken && [...batches, suggestionRequests].every(batch => batch.length < AUDIT_BATCH)
        && [questionSets, questionAnswers].every(batch => batch.length < ASK_CONTENT_BATCH)) phase = "complete";
    }
    if (phase === "complete") {
      await patchMediaJob(ctx, job, { state: "completed", phase, leaseId: undefined, leaseExpiresAt: undefined, updatedAt: now });
      logSettlement(job, "completed");
      if (job.intentId) {
        const intent = await ctx.db.get(job.intentId);
        if (intent?.status === "expiring") {
          const pending = await ctx.db.query("mediaAssets").withIndex("by_intent", q => q.eq("intentId", intent._id).eq("lifecycle", "pending")).first();
          const deleting = await ctx.db.query("mediaAssets").withIndex("by_intent", q => q.eq("intentId", intent._id).eq("lifecycle", "deleting")).first();
          if (!pending && !deleting) await ctx.db.patch(intent._id, { status: "cleaned", updatedAt: now });
        }
      }
    } else {
      await patchMediaJob(ctx, job, { phase, leaseExpiresAt: now + JOB_POLICY.leaseMs, updatedAt: now });
      await ctx.scheduler.runAfter(0, internal.retention.advance, args);
    }
    return true;
  },
});

/** Separate bounded indexed scans keep unrelated resources moving. */
export const recover = internalJobMutation({
  name: "retention:recover", args: {},
  handler: async ctx => {
    if (!await mediaCleanupEnabled(ctx)) return 0;
    const now = Date.now();
    const pending = await ctx.db.query("mediaJobs").withIndex("by_available", q => q.eq("state", "pending").lte("availableAt", now)).take(SWEEP_LIMIT);
    const expired = await ctx.db.query("mediaJobs").withIndex("by_lease", q => q.eq("state", "running").lte("leaseExpiresAt", now)).take(SWEEP_LIMIT);
    for (const job of [...pending, ...expired]) await ctx.scheduler.runAfter(0, internal.media_job_actions.run, { jobId: job._id });
    return pending.length + expired.length;
  },
});

export const expireIntents = internalJobMutation({
  name: "retention:expireIntents", args: {},
  handler: async ctx => {
    if (!await hasLegacyAccess(ctx)) return 0;
    const intents = await ctx.db.query("uploadIntents").withIndex("by_expires_at", q => q.eq("status", "pending").lte("expiresAt", Date.now())).take(SWEEP_LIMIT);
    for (const intent of intents) {
      // Accepted pending uploads are bounded by the 10 image + 3 video budget.
      const assets = await ctx.db.query("mediaAssets").withIndex("by_intent", q => q.eq("intentId", intent._id).eq("lifecycle", "pending")).take(MAX_MEDIA_FILES);
      const jobs = await reserveIntentAssets(ctx, intent, assets, "intent_expiry");
      const deleting = await ctx.db.query("mediaAssets").withIndex("by_intent", q => q.eq("intentId", intent._id).eq("lifecycle", "deleting")).first();
      await ctx.db.patch(intent._id, { status: jobs.length || deleting ? "expiring" : "cleaned", updatedAt: Date.now() });
    }
    return intents.length;
  },
});

export const claimPurges = internalJobMutation({
  name: "retention:claimPurges", args: {},
  handler: async ctx => {
    if (!await mediaCleanupEnabled(ctx)) return 0;
    const now = Date.now();
    const tickets = await ctx.db.query("tickets").withIndex("by_lifecycle_archive", q => q.eq("lifecycle", "archived").eq("purgeBlocked", undefined).lte("archivedAt", now - ARCHIVE_RETENTION_MS)).take(SWEEP_LIMIT);
    for (const ticket of tickets) {
      const assets = await purgeAssets(ctx, ticket);
      const jobId = await createMediaJob(ctx, { kind: "ticket_purge", resourceScope: `ticket:${ticket._id}`, ticketId: ticket._id, keys: ticket.media.map(file => file.key) });
      if (!assets) {
        await failJob(ctx, (await ctx.db.get(jobId))!, "ownership_conflict");
        await ctx.db.patch(ticket._id, { purgeBlocked: true });
        continue;
      }
      for (const asset of assets) await ctx.db.patch(asset._id, { lifecycle: "deleting", jobId, updatedAt: now });
      // Archive already removed this Ticket from totals; finalization never decrements again.
      await ctx.db.patch(ticket._id, { lifecycle: "purging", version: ticket.version + 1, updatedAt: now });
    }
    return tickets.length;
  },
});

/** Ops repairs ownership/configuration first; requeue retains keys and completed progress. */
export const requeue = internalJobMutation({
  name: "retention:requeue", args: { jobId: v.id("mediaJobs") },
  handler: (ctx, args) => requeueJob(ctx, args.jobId),
});

async function requeueJob(ctx: MutationCtx, jobId: Doc<"mediaJobs">["_id"]) {
  await requireLegacyAccess(ctx);
  const job = await ctx.db.get(jobId);
  if (!job || job.state !== "failed") return false;
  const now = Date.now();
  if (job.intentId && job.phase === "delete_media") {
    for (const key of job.keys) {
      const assets = await ctx.db.query("mediaAssets").withIndex("by_key", q => q.eq("key", key)).take(2);
      const asset = assets[0];
      if (assets.length !== 1 || asset.intentId !== job.intentId || asset.ticketId) return false;
      if (asset.jobId !== job._id || (asset.lifecycle !== "deleting" && asset.lifecycle !== "deleted")) return false;
    }
  }
  if (job.kind === "ticket_purge" && job.ticketId) {
    const ticket = await ctx.db.get(job.ticketId);
    if (ticket?.lifecycle === "archived") {
      if (process.env.MEDIA_CLEANUP_ENABLED !== "true" || ticket.archivedAt === undefined
        || ticket.archivedAt > now - ARCHIVE_RETENTION_MS) return false;
      const assets = await purgeAssets(ctx, ticket);
      if (!assets || ticket.media.length !== job.keys.length || ticket.media.some(file => !job.keys.includes(file.key))) return false;
      for (const asset of assets) await ctx.db.patch(asset._id, { lifecycle: "deleting", jobId: job._id, updatedAt: now });
      await ctx.db.patch(ticket._id, { lifecycle: "purging", purgeBlocked: undefined, version: ticket.version + 1, updatedAt: now });
    } else if (job.phase !== "delete_events" && ticket?.lifecycle !== "purging") return false;
  }
  await patchMediaJob(ctx, job, { state: "pending", attempt: 0, availableAt: now, lastOutcome: undefined,
    leaseId: undefined, leaseExpiresAt: undefined, updatedAt: now });
  if (process.env.MEDIA_CLEANUP_ENABLED === "true") await ctx.scheduler.runAfter(0, internal.media_job_actions.run, { jobId: job._id });
  return true;
}

export const requeueFailed = ownerMutation({
  name: "retention:requeueFailed", args: { jobId: v.id("mediaJobs") },
  handler: (ctx, args) => requeueJob(ctx, args.jobId),
});

export const health = staffQuery({
  name: "retention:health", args: {},
  handler: async ctx => {
    await requireLegacyAccess(ctx);
    const counts = emptyJobCounts();
    for (const key of Object.keys(counts)) {
      const counter = await ctx.db.query("mediaJobCounters").withIndex("by_key", q => q.eq("key", key)).unique();
      counts[key] = counter?.count ?? 0;
    }
    const oldest = await ctx.db.query("mediaJobs").withIndex("by_state_created", q => q.eq("state", "pending")).first();
    return { counts, oldestPendingAt: oldest?.createdAt ?? null,
      configuration: { storage: mediaFilesHost() !== null, mediaCleanupEnabled: process.env.MEDIA_CLEANUP_ENABLED === "true" } };
  },
});

export const diagnostics = staffQuery({
  name: "retention:diagnostics",
  args: { view: v.union(v.literal("failed"), v.literal("pending"), v.literal("expired")), paginationOpts: paginationOptsValidator },
  handler: async (ctx, args) => {
    // eslint-disable-next-line local/no-clock-in-queries -- a lease ends by the server's time, and observedAt says when that was
    const now = Date.now();
    await requireLegacyAccess(ctx);
    const pagination = { ...args.paginationOpts, numItems: Math.max(1, Math.min(25, args.paginationOpts.numItems)) };
    const result = await (args.view === "expired"
      ? ctx.db.query("mediaJobs").withIndex("by_lease", q => q.eq("state", "running").lte("leaseExpiresAt", now))
      : ctx.db.query("mediaJobs").withIndex("by_state_created", q => q.eq("state", args.view === "failed" ? "failed" : "pending"))).paginate(pagination);
    return { ...result, observedAt: now, page: await Promise.all(result.page.map(async job => {
      const ticket = job.ticketId ? await ctx.db.get(job.ticketId) : null;
      // Only a Ticket-linked purge with a readable Ticket in this deployment gets a reference.
      const readable = job.kind === "ticket_purge" && ticket && ticket.lifecycle !== "purging"
        && await activeDeploymentProject(ctx, ticket.projectId);
      return {
        jobId: job._id, kind: job.kind, state: job.state, phase: job.phase, attempt: job.attempt, maxAttempts: job.maxAttempts,
        exhausted: job.state === "failed" && job.attempt >= job.maxAttempts,
        lastOutcome: job.lastOutcome ?? null, createdAt: job.createdAt, availableAt: job.availableAt,
        leaseExpiresAt: job.leaseExpiresAt ?? null,
        purgeBlocked: ticket?.purgeBlocked === true,
        ticket: readable && ticket ? { id: ticket._id, projectKey: ticket.projectKey, ticketNumber: ticket.ticketNumber, archived: ticket.lifecycle === "archived" } : null,
      };
    })) };
  },
});
