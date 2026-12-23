/**
 * Hosted Ticket pages: reservation, staging, atomic publication, revocation and
 * reclaim. HTTP routes stage bytes in Convex File Storage; this module owns every
 * row transition and checks Ticket write access, Project access and lifecycle on
 * reservation and again on commit.
 */
import { v } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { actorFields, assertCanWriteTicket, type Actor } from "../authz";
import { normalizeRequestId } from "../ticket_requests";
import { formatTicketNumber, parseTicketReference } from "../../shared/ticket-numbers";
import { PAGE_LIMITS, pageContentType, pageFingerprintInput, pageUrl, sha256Hex, validatePageBundle,
  type PageManifestEntry } from "../../shared/ticket-pages";
import { mutationOperation, queryOperation } from "./operation";
import { readableTicket, requireWritableTicket } from "./operations";
import { requireUsableProject } from "./projects";
import { mediaCleanupEnabled, requireLegacyAccess } from "../pilot_access";

export const STAGING_TTL_MS = 15 * 60 * 1000;
export const PAGE_SWEEP_LIMIT = 10;
/**
 * A write claimed now can only land in storage while the publishing action runs
 * (Convex actions stop after 10 minutes), so its blob is created inside this window.
 */
export const PAGE_WRITE_WINDOW_MS = 11 * 60 * 1000;
/** Storage rows read per reconciliation pass; later passes resume from `scannedTo`. */
export const PAGE_WRITE_SCAN = 100;
/** Recent storage commits may still be settling; missing-blob conclusions wait this long. */
const WRITE_SETTLE_MS = 5_000;
const MAX_OPEN_WRITES = PAGE_LIMITS.maxFiles * 2;

type Ctx = QueryCtx | MutationCtx;
type AnyActor = Actor<Id<"customers">>;

const manifestValidator = v.array(v.object({ path: v.string(), size: v.number(), sha256: v.string(), rasterType: v.optional(v.string()) }));

export function siteUrl() {
  const url = process.env.CONVEX_SITE_URL;
  if (!url) throw new Error("PAGE_HOST_NOT_CONFIGURED");
  return url.replace(/\/+$/, "");
}

function pageFacts(ticket: Doc<"tickets"> | null, row: Doc<"ticketPages">) {
  return {
    _id: row._id,
    entryPath: row.entryPath,
    fileCount: row.files.length,
    totalBytes: row.totalBytes,
    publishedAt: row.publishedAt ?? row.createdAt,
    ...(ticket ? { ticket: formatTicketNumber(ticket.ticketNumber, ticket.projectKey) } : {}),
  };
}

function publicPage(ticket: Doc<"tickets"> | null, row: Doc<"ticketPages">) {
  return { ...pageFacts(ticket, row), url: pageUrl(siteUrl(), row.shareKey!, row.entryPath) };
}

/** What the publisher gets back. A staff-only page has no address of its own. */
const publishedPage = (ticket: Doc<"tickets">, row: Doc<"ticketPages">): ReturnType<typeof pageFacts> & { url?: string } =>
  row.audience ? pageFacts(ticket, row) : publicPage(ticket, row);

/** Private per-write marker carried in the stored blob's content type. Never served. */
export function pageWriteType(marker: string) {
  return `application/vnd.ticket-page-write; write=${marker}`;
}

function hexToBase64(hex: string) {
  let binary = "";
  for (let index = 0; index < hex.length; index += 2) binary += String.fromCharCode(parseInt(hex.slice(index, index + 2), 16));
  return btoa(binary);
}

/** Lowercase hex: Blob types are lowercased, so the marker must survive that. */
function makeWriteMarker() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
}

export function makeShareKey() {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Replays belong to the same durable principal: one customer, or one named staff member. */
function sameActor(row: Doc<"ticketPages">, actor: AnyActor) {
  const fields: { actorRole: string; actorCustomerId?: string; actorStaffId?: string } = actorFields(actor);
  return row.actorRole === fields.actorRole && row.actorCustomerId === fields.actorCustomerId && row.actorStaffId === fields.actorStaffId;
}

async function ticketByReference(ctx: Ctx, reference: string) {
  const ref = parseTicketReference(reference);
  if (!ref) throw new Error("TICKET_UNAVAILABLE");
  const doc = await ctx.db.query("tickets").withIndex("by_project_ticket", q =>
    q.eq("projectKey", ref.projectKey).eq("ticketNumber", ref.ticketNumber)).unique();
  if (!doc) throw new Error("TICKET_UNAVAILABLE");
  return doc;
}

/** Staff publishing requires current Ticket write access, active lifecycle and Project access. */
async function requirePublishableTicket(ctx: MutationCtx, actor: AnyActor, id: Id<"tickets">) {
  // Hosted pages store blobs like media: pilot deployments keep them disabled.
  await requireLegacyAccess(ctx);
  if (actor.role !== "staff") throw new Error("TICKET_UNAVAILABLE");
  const doc = await requireWritableTicket(ctx, actor, id);
  await requireUsableProject(ctx, actor, doc.projectId);
  return doc;
}

type PageWrite = NonNullable<Doc<"ticketPages">["writes"]>[number];

/**
 * Claims one write per manifest file not yet recorded. The claim is durable
 * before any byte is stored, so an interrupted upload stays attributable.
 */
async function claimWrites(ctx: MutationCtx, row: Doc<"ticketPages">, now: number) {
  const open = row.writes ?? [];
  const missing = row.manifest.filter(entry => !row.files.some(file => file.path === entry.path));
  if (open.length + missing.length > MAX_OPEN_WRITES) throw new Error("PAGE_UPLOAD_BUSY");
  const claimed: PageWrite[] = missing.map(({path, size, sha256}) => ({ path, size, sha256, marker: makeWriteMarker(), claimedAt: now, scannedTo: now - 1_000 }));
  await ctx.db.patch(row._id, { writes: [...open, ...claimed], writeCheckAt: row.writeCheckAt ?? now + PAGE_WRITE_WINDOW_MS });
  return claimed.map(write => ({ path: write.path, marker: write.marker, contentType: pageWriteType(write.marker) }));
}

/**
 * Resolves unrecorded writes from storage metadata. A blob is attributed only by
 * its exact private marker; size and hash must also match before it is adopted.
 * Found blobs are adopted while staging or else recorded as discarded for the
 * gated reclaim. A write is dropped as never stored only after its whole window
 * has been scanned. Reads at most PAGE_WRITE_SCAN storage rows per pass.
 */
export async function reconcilePageWrites(ctx: MutationCtx, pageId: Id<"ticketPages">) {
  const row = await ctx.db.get(pageId);
  const writes = row?.writes ?? [];
  if (!row || writes.length === 0) return row;
  const now = Date.now();
  const settled = now - WRITE_SETTLE_MS;
  const from = Math.min(...writes.map(write => write.scannedTo));
  const until = Math.min(now, Math.max(...writes.map(write => write.claimedAt + PAGE_WRITE_WINDOW_MS)));
  const blobs = await ctx.db.system.query("_storage")
    .withIndex("by_creation_time", q => q.gt("_creationTime", from).lte("_creationTime", until)).take(PAGE_WRITE_SCAN);
  const complete = blobs.length < PAGE_WRITE_SCAN;
  const reached = complete ? Math.min(until, settled) : blobs[blobs.length - 1]._creationTime;
  const byType = new Map(blobs.flatMap(blob => blob.contentType ? [[blob.contentType, blob] as const] : []));
  const files = [...row.files];
  const discarded = [...row.discarded];
  const remaining: PageWrite[] = [];
  for (const write of writes) {
    const blob = byType.get(pageWriteType(write.marker));
    const windowEnd = write.claimedAt + PAGE_WRITE_WINDOW_MS;
    if (!blob) {
      if (reached < windowEnd) remaining.push({ ...write, scannedTo: Math.max(write.scannedTo, reached) });
      continue;
    }
    if (files.some(file => file.storageId === blob._id) || discarded.includes(blob._id)) continue;
    const expected = row.manifest.find(entry => entry.path === write.path);
    const usable = row.state === "staging" && expected?.sha256 === write.sha256 && expected.size === write.size
      && blob.size === write.size && blob.sha256 === hexToBase64(write.sha256) && !files.some(file => file.path === write.path);
    if (usable) files.push({ path: write.path, sha256: write.sha256, size: write.size, contentType: expected?.rasterType ?? pageContentType(write.path)!, storageId: blob._id });
    else discarded.push(blob._id);
  }
  await ctx.db.patch(row._id, {
    files, discarded, writes: remaining, writeCheckAt: remaining.length ? now + 60_000 : undefined, updatedAt: now,
    ...(discarded.length > row.discarded.length ? { reclaimAfter: row.reclaimAfter ?? now } : {}),
  });
  return (await ctx.db.get(row._id))!;
}

/** Due rows only: the normal path clears its claims when recording. */
export async function reconcileDuePageWrites(ctx: MutationCtx) {
  const rows = await ctx.db.query("ticketPages").withIndex("by_write_check", q => q.gte("writeCheckAt", 0).lte("writeCheckAt", Date.now())).take(PAGE_SWEEP_LIMIT);
  for (const row of rows) await reconcilePageWrites(ctx, row._id);
  return rows.length;
}

function stagedView(row: Doc<"ticketPages">) {
  return row.files.map(file => ({ path: file.path, sha256: file.sha256 }));
}

/** Runs before the HTTP route reads or hashes any request body. */
export const authorizePublish = mutationOperation({
  args: { ticket: v.string(), requestId: v.string() },
  handler: async (ctx, args) => {
    const ticket = await ticketByReference(ctx, args.ticket);
    await requirePublishableTicket(ctx, ctx.actor, ticket._id);
    const requestId = normalizeRequestId(args.requestId);
    const row = await ctx.db.query("ticketPages").withIndex("by_request", q => q.eq("requestId", requestId)).unique();
    if (row && !sameActor(row, ctx.actor)) throw new Error("TICKET_UNAVAILABLE");
    if (row && row.ticketId !== ticket._id) throw new Error("PAGE_REQUEST_CONFLICT");
    // A repeated command found this page again: it is about to be linked, so it is not an old one.
    if (row?.audience && row.state === "published") await ctx.db.patch(row._id, { updatedAt: Date.now() });
    return {
      ticketId: ticket._id, digest: row?.inputDigest,
      manifest: row?.manifest ?? null,
      published: row?.state === "published" ? publishedPage(ticket, row) : null,
    };
  },
});

export const reservePage = mutationOperation({
  args: { ticket: v.string(), requestId: v.string(), entry: v.string(), manifest: manifestValidator, sourceDigest:v.optional(v.string()),
    audience: v.optional(v.literal("staff")) },
  handler: async (ctx, args) => {
    const { actor, session } = ctx;
    const requestId = normalizeRequestId(args.requestId);
    const located = await ticketByReference(ctx, args.ticket);
    const ticket = await requirePublishableTicket(ctx, actor, located._id);
    const bundle = validatePageBundle(args.entry, args.manifest);
    if (bundle.files.some(file => !/^[0-9a-f]{64}$/.test(file.sha256))) throw new Error("PAGE_FILE_INVALID");
    const manifest: PageManifestEntry[] = bundle.files.map(({ path, size, sha256, rasterType }) => ({ path, size, sha256, rasterType }));
    const inputDigest = args.sourceDigest ?? await sha256Hex(new TextEncoder().encode(pageFingerprintInput({ ticketId: ticket._id, entry: bundle.entry, files: manifest, audience: args.audience })));
    const now = Date.now();
    const requireRoom = async () => {
      const limit = args.audience ? PAGE_LIMITS.maxStaffPagesPerTicket : PAGE_LIMITS.maxPagesPerTicket;
      const inState = (state: "published" | "staging") => ctx.db.query("ticketPages")
        .withIndex("by_ticket_audience", q => q.eq("ticketId", ticket._id).eq("audience", args.audience).eq("state", state)).take(limit);
      const published = await inState("published");
      const staging = await inState("staging");
      // Pages whose step was never saved make room first; a newer one may still be about to be linked.
      const retired = args.audience ? await retireUnlinkedPages(ctx, published.filter(row => row.updatedAt <= now - STAGING_TTL_MS)) : 0;
      if (published.length - retired + staging.length >= limit) throw new Error(args.audience ? "PAGE_STEP_LIMIT_REACHED" : "PAGE_LIMIT_REACHED");
    };
    const existing = await ctx.db.query("ticketPages").withIndex("by_request", q => q.eq("requestId", requestId)).unique();
    if (existing) {
      // No content comparison or result is exposed to another actor.
      if (!sameActor(existing, actor)) throw new Error("TICKET_UNAVAILABLE");
      if (existing.ticketId !== ticket._id || existing.inputDigest !== inputDigest) throw new Error("PAGE_REQUEST_CONFLICT");
      if (existing.state === "published") return { state: "published" as const, pageId: existing._id, page: publishedPage(ticket, existing) };
      // Revoking a shared link is final. A staff-only page retired with its step may be linked again.
      if (existing.state === "revoked" && !existing.audience) throw new Error("PAGE_REVOKED");
      // An upload still in progress already has its place; any other page needs a free one.
      if (existing.state !== "staging") await requireRoom();
      // Retry of an interrupted or abandoned upload: keep recorded blobs, extend staging,
      // then adopt any blob an interrupted run stored but never recorded.
      await ctx.db.patch(existing._id, { state: "staging", revokedAt: undefined, sessionId: session._id, expiresAt: now + STAGING_TTL_MS,
        reclaimAfter: existing.discarded.length ? existing.reclaimAfter ?? now : undefined, updatedAt: now });
      const current = (await reconcilePageWrites(ctx, existing._id))!;
      return { state: "staging" as const, pageId: existing._id, manifest: current.manifest, staged: stagedView(current), writes: await claimWrites(ctx, current, now) };
    }
    await requireRoom();
    const pageId = await ctx.db.insert("ticketPages", {
      ticketId: ticket._id, projectId: ticket.projectId, requestId, ...actorFields(actor), sessionId: session._id,
      ...(args.audience ? { audience: args.audience } : {}), inputDigest, entryPath: bundle.entry, manifest, files: [], discarded: [], totalBytes: bundle.totalBytes,
      state: "staging", expiresAt: now + STAGING_TTL_MS, createdAt: now, updatedAt: now,
    });
    return { state: "staging" as const, pageId, manifest, staged: [], writes: await claimWrites(ctx, (await ctx.db.get(pageId))!, now) };
  },
});

/**
 * Records one stored blob against its reservation. Ownership is always
 * recorded, even when the blob can no longer be used, so only the gated reclaim
 * sweep ever deletes page storage.
 */
export async function recordStagedFile(ctx: MutationCtx, args: { pageId: Id<"ticketPages">; marker: string; path: string; sha256: string; size: number; storageId: Id<"_storage"> }) {
  const row = await ctx.db.get(args.pageId);
  if (!row) throw new Error("PAGE_UNAVAILABLE");
  // Reconciliation may already have recorded this exact blob.
  if (row.files.some(file => file.storageId === args.storageId) || row.discarded.includes(args.storageId)) return false;
  const now = Date.now();
  const writes = (row.writes ?? []).filter(write => write.marker !== args.marker);
  const claimed = writes.length < (row.writes ?? []).length;
  const claim = { writes, writeCheckAt: writes.length ? row.writeCheckAt : undefined };
  const expected = row.manifest.find(file => file.path === args.path);
  const usable = claimed && row.state === "staging" && expected && expected.sha256 === args.sha256 && expected.size === args.size
    && !row.files.some(file => file.path === args.path);
  if (!usable) {
    await ctx.db.patch(row._id, { ...claim, discarded: [...row.discarded, args.storageId], reclaimAfter: row.reclaimAfter ?? now, updatedAt: now });
    return false;
  }
  await ctx.db.patch(row._id, { ...claim, files: [...row.files, { path: args.path, sha256: args.sha256, size: args.size,
    contentType: expected.rasterType ?? pageContentType(args.path)!, storageId: args.storageId }], updatedAt: now });
  return true;
}

export const commitPage = mutationOperation({
  args: { pageId: v.id("ticketPages") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.pageId);
    if (!row || !sameActor(row, ctx.actor)) throw new Error("TICKET_UNAVAILABLE");
    const ticket = await requirePublishableTicket(ctx, ctx.actor, row.ticketId);
    if (row.state === "published") return publishedPage(ticket, row);
    if (row.state !== "staging") throw new Error(row.state === "revoked" ? "PAGE_REVOKED" : "PAGE_UPLOAD_EXPIRED");
    const complete = row.files.length === row.manifest.length && row.manifest.every(expected =>
      row.files.some(file => file.path === expected.path && file.sha256 === expected.sha256 && file.size === expected.size));
    if (!complete) throw new Error("PAGE_UPLOAD_INCOMPLETE");
    const now = Date.now();
    const change = { publishedAt: now, updatedAt: now, ...(row.audience ? {} : { shareKey: makeShareKey() }) };
    await ctx.db.patch(row._id, { state: "published", ...change });
    return publishedPage(ticket, { ...row, ...change });
  },
});

/** A definitive rejection ends staging; the gated sweep reclaims recorded blobs. */
export async function abandonPage(ctx: MutationCtx, pageId: Id<"ticketPages">) {
  const row = await ctx.db.get(pageId);
  if (!row || row.state !== "staging") return false;
  const now = Date.now();
  await ctx.db.patch(row._id, { state: "abandoned", reclaimAfter: row.reclaimAfter ?? now, updatedAt: now });
  return true;
}

export const listTicketPages = queryOperation({
  args: { id: v.id("tickets") },
  handler: async (ctx, args) => {
    const ticket = await readableTicket(ctx, ctx.actor, args.id);
    if (!ticket) return [];
    // Staff-only pages belong to steps and are never listed here, for staff or customers.
    const rows = await ctx.db.query("ticketPages").withIndex("by_ticket_audience", q => q.eq("ticketId", ticket._id).eq("audience", undefined).eq("state", "published"))
      .order("desc").take(PAGE_LIMITS.maxPagesPerTicket);
    return rows.map(row => publicPage(null, row));
  },
});

export const revokeTicketPage = mutationOperation({
  args: { pageId: v.id("ticketPages") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.pageId);
    const ticket = row ? await readableTicket(ctx, ctx.actor, row.ticketId) : null;
    if (!row || !ticket || (row.audience && ctx.actor.role !== "staff")) throw new Error("PAGE_UNAVAILABLE");
    assertCanWriteTicket(ctx.actor, ticket);
    if (row.state === "revoked") return { revoked: false };
    if (row.state !== "published") throw new Error("PAGE_UNAVAILABLE");
    await revoke(ctx, row);
    return { revoked: true };
  },
});

async function revoke(ctx: MutationCtx, row: Doc<"ticketPages">) {
  const now = Date.now();
  await ctx.db.patch(row._id, { state: "revoked", revokedAt: now, reclaimAfter: row.reclaimAfter ?? now, updatedAt: now });
}

/** A removed part keeps its links for Undo, but it no longer keeps a page. */
async function isLinked(ctx: MutationCtx, pageId: Id<"ticketPages">) {
  const seen = new Set<string>();
  for await (const { ticketId, part } of ctx.db.query("ticketStepLinks").withIndex("by_page", q => q.eq("pageId", pageId))) {
    if (seen.has(part)) continue;
    seen.add(part);
    if (await ctx.db.query("ticketParts").withIndex("by_ticket_key", q => q.eq("ticketId", ticketId).eq("key", part)).first()) return true;
  }
  return false;
}

/** Staff-only pages live as long as a step links to them. */
export async function retireUnlinkedPages(ctx: MutationCtx, rows: Array<Doc<"ticketPages"> | null>) {
  let retired = 0;
  for (const row of rows) {
    if (row?.audience !== "staff" || row.state !== "published") continue;
    if (await isLinked(ctx, row._id)) continue;
    await revoke(ctx, row);
    retired++;
  }
  return retired;
}

export const VIEW_TTL_MS = 60 * 60 * 1000;

/**
 * A viewing address for one staff member and one staff-only page. It works for up
 * to an hour, so a copied address stops on its own; opening again reuses a fresh one.
 */
export const openStaffPage = mutationOperation({
  args: { id: v.id("tickets"), pageId: v.id("ticketPages"), path: v.string() },
  handler: async (ctx, args) => {
    const { actorStaffId: staffId } = actorFields(ctx.actor) as { actorStaffId?: Id<"staff"> };
    const ticket = ctx.actor.role === "staff" ? await readableTicket(ctx, ctx.actor, args.id) : null;
    const page = ticket ? await ctx.db.get(args.pageId) : null;
    if (!ticket || ticket.lifecycle !== "active" || page?.ticketId !== ticket._id || page.audience !== "staff" || page.state !== "published"
      || !page.files.some(file => file.path === args.path)) return null;
    const now = Date.now();
    const mine = await ctx.db.query("ticketPageViews").withIndex("by_viewer", q => q.eq("pageId", page._id).eq("staffId", staffId)).take(10);
    for (const view of mine) if (view.expiresAt <= now) await ctx.db.delete(view._id);
    const fresh = mine.find(view => view.expiresAt > now + VIEW_TTL_MS / 2);
    const key = fresh?.key ?? makeShareKey();
    if (!fresh) await ctx.db.insert("ticketPageViews", { ticketId: ticket._id, pageId: page._id, ...(staffId ? { staffId } : {}), key, expiresAt: now + VIEW_TTL_MS });
    return pageUrl(siteUrl(), key, args.path);
  },
});

/** The page behind a share link, or behind a staff member's viewing address. */
async function servedPage(ctx: QueryCtx, key: string) {
  const shared = await ctx.db.query("ticketPages").withIndex("by_share_key", q => q.eq("shareKey", key)).unique();
  if (shared) return { row: shared, framed: false };
  const view = await ctx.db.query("ticketPageViews").withIndex("by_key", q => q.eq("key", key)).unique();
  if (!view || view.expiresAt <= Date.now()) return null;
  // Access that ended since then ends here too.
  if (view.staffId && (await ctx.db.get(view.staffId))?.status !== "active") return null;
  const row = await ctx.db.get(view.pageId);
  return row && { row, framed: true };
}

/** Every HTML and asset read rechecks publication, revocation and Ticket lifecycle. */
export async function resolveServedFile(ctx: QueryCtx, shareKey: string, path: string | undefined) {
  const served = await servedPage(ctx, shareKey);
  if (served?.row.state !== "published") return null;
  const { row, framed } = served;
  const ticket = await ctx.db.get(row.ticketId);
  if (!ticket || ticket.lifecycle !== "active") return null;
  if (path === undefined) return { redirect: row.entryPath, framed };
  const file = row.files.find(item => item.path === path);
  return file ? { storageId: file.storageId, contentType: file.contentType, sha256: file.sha256, framed } : null;
}

/** Expiry only records the reservation as abandoned; it never deletes bytes. */
export async function expireStagingPages(ctx: MutationCtx) {
  const now = Date.now();
  const rows = await ctx.db.query("ticketPages").withIndex("by_state_expires", q => q.eq("state", "staging").lte("expiresAt", now)).take(PAGE_SWEEP_LIMIT * 2);
  for (const row of rows) await ctx.db.patch(row._id, { state: "abandoned", reclaimAfter: row.reclaimAfter ?? now, updatedAt: now });
  return rows.length;
}

/**
 * Deletes only blobs recorded on a page row, behind MEDIA_CLEANUP_ENABLED (legacy deployments only).
 * Published and staging rows lose only their discarded duplicates. Unresolved
 * writes stay on the row until reconciliation records or drops them.
 */
export async function reclaimPageStorage(ctx: MutationCtx) {
  if (!await mediaCleanupEnabled(ctx)) return 0;
  const now = Date.now();
  const rows = await ctx.db.query("ticketPages").withIndex("by_reclaim", q => q.gte("reclaimAfter", 0).lte("reclaimAfter", now)).take(PAGE_SWEEP_LIMIT);
  for (const row of rows) {
    const terminal = row.state === "revoked" || row.state === "abandoned";
    for (const storageId of [...row.discarded, ...(terminal ? row.files.map(file => file.storageId) : [])]) {
      if (await ctx.db.system.get(storageId)) await ctx.storage.delete(storageId);
    }
    await ctx.db.patch(row._id, { discarded: [], ...(terminal ? { files: [] } : {}), reclaimAfter: undefined, updatedAt: now });
  }
  return rows.length;
}

/**
 * Ticket purge retires its pages in bounded batches before audit removal ends.
 * Returns true once no published or staging page remains.
 */
export async function retireTicketPages(ctx: MutationCtx, ticketId: Id<"tickets">) {
  const now = Date.now();
  let remaining = false;
  for (const state of ["published", "staging"] as const) {
    const rows = await ctx.db.query("ticketPages").withIndex("by_ticket", q => q.eq("ticketId", ticketId).eq("state", state)).take(PAGE_SWEEP_LIMIT * 5);
    if (rows.length === PAGE_SWEEP_LIMIT * 5) remaining = true;
    for (const row of rows) {
      await ctx.db.patch(row._id, { state: state === "published" ? "revoked" : "abandoned",
        ...(state === "published" ? { revokedAt: now } : {}), reclaimAfter: row.reclaimAfter ?? now, updatedAt: now });
    }
  }
  return !remaining;
}
