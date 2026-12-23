/**
 * Hosted Ticket pages: reservation, staging, atomic publication, revocation and
 * reclaim. HTTP routes stage bytes in Convex File Storage, or behind the page
 * Worker for a template page; this module owns every row transition and checks Ticket write access, Project access and lifecycle on
 * reservation and again on commit.
 */
import { v } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc, Id } from "../_generated/dataModel";
import { actorFields, assertCanWriteTicket, type Actor } from "../authz";
import { normalizeRequestId } from "../ticket_requests";
import { formatTicketNumber, parseTicketReference } from "../../shared/ticket-numbers";
import type { PageView } from "../../shared/page-pass";
import { isPageSource, outsideLine, PAGE_LIMITS, pageContentType, pageFingerprintInput, pageUrl, sha256Hex, validatePageBundle, validateTemplateFiles,
  type PageManifestEntry } from "../../shared/ticket-pages";
import { pageAddress, pageFilesHost, pageFolder, pageFrames } from "./page_files";
import { internal } from "../_generated/api";
import { askQuestionValidator } from "../ask_schema";
import { ASK_LIMITS } from "../../shared/customer-asks";
import { draftForPage, endPageAsk, pageAskFor, replacePageAsk, requireReplaceableAsk } from "./asks";
import { ticketAsks } from "./ask_hooks";
import { mutationOperation, queryOperation } from "./operation";
import { readableTicket, requireWritableTicket } from "./operations";
import { requireUsableProject } from "./projects";
import { hasLegacyAccess, mediaCleanupEnabled, requireLegacyAccess } from "../pilot_access";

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
const templateValidator = v.object({ name: v.string(), title: v.union(v.string(), v.object({ th: v.string(), en: v.string() })), preview: v.optional(v.string()), priced: v.optional(v.literal(true)), asks: v.optional(v.literal(true)) });

/** Everybody else reads a page's source as data, so its type says no more than that. */
const storedType = (file: Pick<PageManifestEntry, "path" | "rasterType">) => file.rasterType ?? pageContentType(file.path) ?? "application/json; charset=utf-8";

export function siteUrl() {
  const url = process.env.CONVEX_SITE_URL;
  if (!url) throw new Error("PAGE_HOST_NOT_CONFIGURED");
  return url.replace(/\/+$/, "");
}

/** Whether this side of a Ticket may know of the page at all. */
export const pageVisible = (row: Doc<"ticketPages">, reader: "staff" | "customer") => row.template ? reader === "staff" || row.audience !== "staff" : row.audience === undefined;

/** The address anyone may open. Only a page shared that way has one. */
export function pageLink(row: Doc<"ticketPages">) {
  if (row.audience !== undefined || !row.shareKey) return undefined;
  const site = row.folder ? pageFilesHost()?.url : siteUrl();
  return site && pageUrl(site, row.shareKey, row.entryPath);
}

/**
 * What a list or the publisher gets. No `url`: there is no address for everybody.
 * `appUrl` is where staff see it, signed in, and `customerUrl` where its customer does.
 */
export function publishedPage(ticket: Doc<"tickets">, row: Doc<"ticketPages">, staff = true) {
  const url = pageLink(row), [app] = pageFrames(), place = `?project=${ticket.projectKey}&ticket=${row.ticketId}&page=${row._id}`;
  return {
    _id: row._id,
    entryPath: row.entryPath,
    fileCount: row.manifest.filter(file => !isPageSource(file.path)).length,
    totalBytes: row.totalBytes,
    publishedAt: row.publishedAt ?? row.createdAt,
    ticket: formatTicketNumber(ticket.ticketNumber, ticket.projectKey),
    ...(url ? { url } : {}),
    ...(row.audience ? { audience: row.audience } : {}),
    ...(row.template && row.title !== undefined ? { template: row.template, title: row.title, ...(staff && row.priced ? { priced: true as const } : {}), ...(app && staff ? { appUrl: `${app}/staff${place}` } : {}), ...(app && staff && row.audience === "customer" ? { customerUrl: outsideLine(`${app}/customer${place}`) } : {}) } : {}),
  };
}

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
  // A file for R2 needs no marker: its place there is known, so it is simply sent again.
  const missing = row.manifest.filter(entry => (!row.folder || isPageSource(entry.path)) && !row.files.some(file => file.path === entry.path));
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
    if (usable) files.push({ path: write.path, sha256: write.sha256, size: write.size, contentType: storedType(expected), storageId: blob._id });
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

/**
 * The page a new version is for. It stays the same kind of page, and a page anybody
 * with the link can open never gains a price this way: that needs somebody's second look.
 */
async function requireReplaceable(ctx: MutationCtx, ticketId: Id<"tickets">, pageId: Id<"ticketPages">, next?: { name: string; priced?: true; asks?: true }) {
  const page = await ctx.db.get(pageId);
  if (page?.ticketId !== ticketId || !page.template || !page.folder || page.state !== "published") throw new Error("PAGE_UNAVAILABLE");
  if (next && next.name !== page.template) throw new Error("PAGE_REPLACE_KIND");
  if (next?.priced && !page.priced && page.audience === undefined) throw new Error("PAGE_PRICE_SHARED");
  await requireReplaceableAsk(ctx, page, next ? next.asks === true : true);
  return page;
}

/** What a finished request made: its own page, or a new version of an older one. */
async function finishedPage(ctx: MutationCtx, row: Doc<"ticketPages">) {
  if (row.state === "published") return row;
  if (row.state !== "revoked" || !row.replaces) return null;
  const page = await ctx.db.get(row.replaces);
  if (page?.state !== "published") throw new Error("PAGE_REVOKED");
  return page;
}

/** Runs before the HTTP route reads or hashes any request body. */
export const authorizePublish = mutationOperation({
  args: { ticket: v.string(), requestId: v.string(), replaces: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const ticket = await ticketByReference(ctx, args.ticket);
    await requirePublishableTicket(ctx, ctx.actor, ticket._id);
    const replaces = args.replaces === undefined ? undefined : ctx.db.normalizeId("ticketPages", args.replaces);
    if (replaces === null) throw new Error("PAGE_UNAVAILABLE");
    const requestId = normalizeRequestId(args.requestId);
    const row = await ctx.db.query("ticketPages").withIndex("by_request", q => q.eq("requestId", requestId)).unique();
    if (row && !sameActor(row, ctx.actor)) throw new Error("TICKET_UNAVAILABLE");
    if (row && (row.ticketId !== ticket._id || row.replaces !== replaces)) throw new Error("PAGE_REQUEST_CONFLICT");
    const finished = row && await finishedPage(ctx, row);
    if (replaces && !finished) await requireReplaceable(ctx, ticket._id, replaces);
    // A repeated command found this page again: it is about to be linked, so it is not an old one.
    if (row?.audience && row.state === "published") await ctx.db.patch(row._id, { updatedAt: Date.now() });
    return {
      ticketId: ticket._id, digest: row?.inputDigest, replaces,
      manifest: row?.manifest ?? null,
      published: finished ? publishedPage(ticket, finished) : null,
    };
  },
});

export const reservePage = mutationOperation({
  args: { ticket: v.string(), requestId: v.string(), entry: v.string(), manifest: manifestValidator, sourceDigest:v.optional(v.string()),
    audience: v.optional(v.literal("staff")), template: v.optional(templateValidator), replaces: v.optional(v.id("ticketPages")) },
  handler: async (ctx, args) => {
    const { actor, session } = ctx;
    // A template page starts with staff. Sharing it is a step of its own.
    const audience = args.template ? "staff" as const : args.audience;
    const { replaces } = args, requestId = normalizeRequestId(args.requestId);
    if (replaces && !args.template) throw new Error("INVALID_INPUT");
    const located = await ticketByReference(ctx, args.ticket);
    const ticket = await requirePublishableTicket(ctx, actor, located._id);
    const bundle = args.template ? validateTemplateFiles(args.manifest) : validatePageBundle(args.entry, args.manifest);
    if (bundle.files.some(file => !/^[0-9a-f]{64}$/.test(file.sha256))) throw new Error("PAGE_FILE_INVALID");
    const manifest: PageManifestEntry[] = bundle.files.map(({ path, size, sha256, rasterType }) => ({ path, size, sha256, rasterType }));
    const inputDigest = args.sourceDigest ?? await sha256Hex(new TextEncoder().encode(pageFingerprintInput({ ticketId: ticket._id, entry: bundle.entry, files: manifest, audience })));
    const now = Date.now();
    const requireRoom = async () => {
      // A new version takes the place of the old one.
      if (replaces) { await requireReplaceable(ctx, ticket._id, replaces, args.template); return; }
      const [limit, full] = args.template ? [PAGE_LIMITS.maxTemplatePagesPerTicket, "PAGE_TEMPLATE_LIMIT_REACHED"]
        : audience ? [PAGE_LIMITS.maxStaffPagesPerTicket, "PAGE_STEP_LIMIT_REACHED"] : [PAGE_LIMITS.maxPagesPerTicket, "PAGE_LIMIT_REACHED"];
      const inState = (state: "published" | "staging") => ctx.db.query("ticketPages").withIndex("by_ticket_kind", q => {
        const rows = q.eq("ticketId", ticket._id).eq("state", state);
        return args.template ? rows.gt("template", undefined) : rows.eq("template", undefined).eq("audience", audience);
      }).take(limit);
      const published = await inState("published");
      const staging = await inState("staging");
      // Pages whose step was never saved make room first; a newer one may still be about to be linked.
      const retired = audience && !args.template ? await retireUnlinkedPages(ctx, published.filter(row => row.updatedAt <= now - STAGING_TTL_MS)) : 0;
      if (published.length - retired + staging.length >= limit) throw new Error(full);
    };
    const existing = await ctx.db.query("ticketPages").withIndex("by_request", q => q.eq("requestId", requestId)).unique();
    if (existing) {
      // No content comparison or result is exposed to another actor.
      if (!sameActor(existing, actor)) throw new Error("TICKET_UNAVAILABLE");
      if (existing.ticketId !== ticket._id || existing.inputDigest !== inputDigest || existing.replaces !== replaces) throw new Error("PAGE_REQUEST_CONFLICT");
      const finished = await finishedPage(ctx, existing);
      if (finished) return { state: "published" as const, pageId: finished._id, page: publishedPage(ticket, finished) };
      // Removing a page is final. Only a page retired with its step may be linked again.
      if (existing.state === "revoked" && (existing.template || existing.audience !== "staff")) throw new Error("PAGE_REVOKED");
      // What is sent now could be removed with the old files.
      if (existing.clearingUntil !== undefined && existing.clearingUntil > now) throw new Error("PAGE_UPLOAD_BUSY");
      // An upload still in progress already has its place; any other page needs a free one.
      if (existing.state !== "staging") await requireRoom();
      // Retry of an interrupted or abandoned upload: keep recorded blobs, extend staging,
      // then adopt any blob an interrupted run stored but never recorded.
      await ctx.db.patch(existing._id, { state: "staging", revokedAt: undefined, sessionId: session._id, expiresAt: now + STAGING_TTL_MS,
        reclaimAfter: existing.discarded.length ? existing.reclaimAfter ?? now : undefined, clearingUntil: undefined, updatedAt: now });
      const current = (await reconcilePageWrites(ctx, existing._id))!;
      return { state: "staging" as const, pageId: existing._id, folder: current.folder, manifest: current.manifest, staged: stagedView(current), writes: await claimWrites(ctx, current, now) };
    }
    await requireRoom();
    // Its questions need a place too. Better to hear that before anything is stored.
    if (args.template?.asks && !replaces && (await ticketAsks(ctx, ticket._id)).length >= ASK_LIMITS.asksPerTicket) throw new Error("ASK_LIMIT");
    const pageId = await ctx.db.insert("ticketPages", {
      ticketId: ticket._id, projectId: ticket.projectId, requestId, ...actorFields(actor), sessionId: session._id,
      ...(replaces ? { replaces } : {}), ...(audience ? { audience } : {}), ...(args.template ? { template: args.template.name, title: args.template.title, ...(args.template.preview ? { preview: args.template.preview } : {}), ...(args.template.priced ? { priced: true as const } : {}) } : {}), inputDigest, entryPath: bundle.entry, manifest, files: [], discarded: [], totalBytes: bundle.totalBytes,
      state: "staging", expiresAt: now + STAGING_TTL_MS, createdAt: now, updatedAt: now,
    });
    // The page's own id and content name its folder, so nothing ever lands in the folder of another version.
    const folder = args.template && pageFolder(pageId, await sha256Hex(new TextEncoder().encode(JSON.stringify(manifest.map(file => [file.path, file.sha256])))));
    if (folder) await ctx.db.patch(pageId, { folder });
    return { state: "staging" as const, pageId, folder, manifest, staged: [], writes: await claimWrites(ctx, (await ctx.db.get(pageId))!, now) };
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
    contentType: storedType(expected), storageId: args.storageId }], updatedAt: now });
  return true;
}

/** Files the page Worker confirmed. What was not recorded here is known from the manifest, so nothing gets lost. */
export async function recordSentFiles(ctx: MutationCtx, pageId: Id<"ticketPages">, paths: string[]) {
  const row = await ctx.db.get(pageId);
  if (!row?.folder || row.state !== "staging") return;
  const sent = row.manifest.filter(file => paths.includes(file.path) && !isPageSource(file.path) && !row.files.some(known => known.path === file.path));
  await ctx.db.patch(row._id, { updatedAt: Date.now(),
    files: [...row.files, ...sent.map(file => ({ path: file.path, size: file.size, sha256: file.sha256, contentType: storedType(file) }))] });
}

export const commitPage = mutationOperation({
  args: { pageId: v.id("ticketPages"), ask: v.optional(v.object({ title: v.string(), questions: v.array(askQuestionValidator) })) },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.pageId);
    if (!row || !sameActor(row, ctx.actor)) throw new Error("TICKET_UNAVAILABLE");
    const ticket = await requirePublishableTicket(ctx, ctx.actor, row.ticketId);
    const finished = await finishedPage(ctx, row);
    if (finished) return publishedPage(ticket, finished);
    if (row.state !== "staging") throw new Error(row.state === "revoked" ? "PAGE_REVOKED" : "PAGE_UPLOAD_EXPIRED");
    const complete = row.files.length === row.manifest.length && row.manifest.every(expected =>
      row.files.some(file => file.path === expected.path && file.sha256 === expected.sha256 && file.size === expected.size));
    if (!complete) throw new Error("PAGE_UPLOAD_INCOMPLETE");
    if (row.replaces) return publishedPage(ticket, await replaceVersion(ctx, ticket, row, row.replaces, args.ask));
    const now = Date.now();
    const change = { publishedAt: now, updatedAt: now, ...(row.audience === undefined ? { shareKey: makeShareKey() } : {}) };
    await ctx.db.patch(row._id, { state: "published", ...change });
    if (args.ask) await draftForPage(ctx, ticket, row._id, args.ask);
    return publishedPage(ticket, { ...row, ...change });
  },
});

/** The page gets the new files under its own id, for the same readers, and `next` ends with the old ones. Nobody is told. */
async function replaceVersion(ctx: Parameters<typeof replacePageAsk>[0], ticket: Doc<"tickets">, next: Doc<"ticketPages">, pageId: Id<"ticketPages">, ask: Parameters<typeof replacePageAsk>[3]) {
  const page = await requireReplaceable(ctx, ticket._id, pageId, { name: next.template!, priced: next.priced, asks: ask && true }), now = Date.now();
  await replacePageAsk(ctx, ticket, page, ask);
  const version = ({ folder, entryPath, manifest, files, totalBytes, title, preview, priced }: Doc<"ticketPages">) => ({ folder, entryPath, manifest, files, totalBytes, title, preview, priced });
  await ctx.db.patch(next._id, { ...version(page), state: "revoked", revokedAt: now, reclaimAfter: now, updatedAt: now });
  await ctx.db.patch(page._id, { ...version(next), publishedAt: now, updatedAt: now });
  return (await ctx.db.get(page._id))!;
}

/** The content file of a template page as it was sent, with its pictures by name, for staff who go on with it. */
export const pageSource = mutationOperation({
  args: { ticket: v.string(), pageId: v.string() },
  handler: async (ctx, args) => {
    await requireLegacyAccess(ctx);
    const ticket = ctx.actor.role === "staff" ? await readableTicket(ctx, ctx.actor, (await ticketByReference(ctx, args.ticket))._id) : null;
    const id = ctx.db.normalizeId("ticketPages", args.pageId), page = id && await ctx.db.get(id);
    if (!ticket) throw new Error("TICKET_UNAVAILABLE");
    const source = page?.files.find(file => isPageSource(file.path))?.storageId;
    if (page?.ticketId !== ticket._id || !page.template || page.state !== "published" || !source) throw new Error("PAGE_UNAVAILABLE");
    return { source, template: page.template };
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
    const published = () => ctx.db.query("ticketPages");
    // Pages behind a step show with their step and are never listed here, for staff or customers.
    const [html, templates] = await Promise.all([
      published().withIndex("by_ticket_kind", q => q.eq("ticketId", ticket._id).eq("state", "published").eq("template", undefined).eq("audience", undefined))
        .order("desc").take(PAGE_LIMITS.maxPagesPerTicket),
      published().withIndex("by_ticket_kind", q => q.eq("ticketId", ticket._id).eq("state", "published").gt("template", undefined)).take(PAGE_LIMITS.maxTemplatePagesPerTicket),
    ]);
    const staff = ctx.actor.role === "staff";
    return [...html, ...templates.filter(row => pageVisible(row, ctx.actor.role))].map(row => ({ ...publishedPage(ticket, row, staff), ticket: undefined })).sort((a, b) => b.publishedAt - a.publishedAt);
  },
});

/** The newest template page this person may open, for the Ticket they are reading. */
export const newestPage = queryOperation({
  args: { id: v.id("tickets") },
  handler: async (ctx, args) => {
    const ticket = await hasLegacyAccess(ctx) ? await readableTicket(ctx, ctx.actor, args.id) : null;
    if (!ticket || ticket.lifecycle !== "active") return null;
    for await (const row of ctx.db.query("ticketPages").withIndex("by_ticket", q => q.eq("ticketId", ticket._id).eq("state", "published")).order("desc")) {
      if (row.template && row.title !== undefined && pageVisible(row, ctx.actor.role)) return { pageId: row._id, template: row.template, title: row.title };
    }
    return null;
  },
});

export const revokeTicketPage = mutationOperation({
  args: { pageId: v.id("ticketPages") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.pageId);
    const ticket = row ? await readableTicket(ctx, ctx.actor, row.ticketId) : null;
    if (!row || !ticket || ((row.audience || row.template) && ctx.actor.role !== "staff")) throw new Error("PAGE_UNAVAILABLE");
    assertCanWriteTicket(ctx.actor, ticket);
    if (row.state === "revoked") return { revoked: false };
    if (row.state !== "published") throw new Error("PAGE_UNAVAILABLE");
    if (row.template) await endPageAsk(ctx, row, true);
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

/** Pages made for a step live as long as a step links to them. A template page stays until somebody removes it. */
export async function retireUnlinkedPages(ctx: MutationCtx, rows: Array<Doc<"ticketPages"> | null>) {
  let retired = 0;
  for (const row of rows) {
    if (row?.audience !== "staff" || row.template || row.state !== "published") continue;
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
    if (!ticket || ticket.lifecycle !== "active" || page?.ticketId !== ticket._id || page.audience !== "staff" || page.folder || page.state !== "published"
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

/**
 * A private address for a template page. The pass in it opens the page at once; from
 * the second minute on the Worker asks `pageView` below. While the page is open the
 * app calls this again: the address that is in use gets a new hour, so pictures that
 * load late still arrive.
 */
export const openPage = mutationOperation({
  args: { id: v.id("tickets"), pageId: v.id("ticketPages") },
  handler: async (ctx, args) => {
    const { staffId, customerId } = ctx.actor as { staffId?: Id<"staff">; customerId?: Id<"customers"> };
    const ticket = await readableTicket(ctx, ctx.actor, args.id);
    const page = ticket && await hasLegacyAccess(ctx) ? await ctx.db.get(args.pageId) : null;
    if (!ticket || ticket.lifecycle !== "active" || page?.ticketId !== ticket._id || !page.folder || page.state !== "published" || !pageVisible(page, ctx.actor.role)) return null;
    const now = Date.now(), expiresAt = now + VIEW_TTL_MS;
    const views = ctx.db.query("ticketPageViews");
    const mine = await (customerId ? views.withIndex("by_customer", q => q.eq("pageId", page._id).eq("customerId", customerId))
      : views.withIndex("by_viewer", q => q.eq("pageId", page._id).eq("staffId", staffId)).filter(q => q.eq(q.field("customerId"), undefined))).take(10);
    const [open] = mine.filter(view => view.expiresAt > now);
    for (const view of mine) if (view !== open) await ctx.db.delete(view._id);
    const key = open?.key ?? makeShareKey();
    if (open) await ctx.db.patch(open._id, { expiresAt });
    else await ctx.db.insert("ticketPageViews", { ticketId: ticket._id, pageId: page._id, ...(staffId ? { staffId } : {}), ...(customerId ? { customerId } : {}), key, expiresAt });
    return { url: await pageAddress(key, page.folder), title: page.title ?? page.entryPath, template: page.template ?? "", version: page.publishedAt, askId: await pageAskFor(ctx, page) };
  },
});

/** The published page behind a share link, or behind one person's own address, while its Ticket is active. */
async function openedPage(ctx: QueryCtx, key: string) {
  const served = await servedPage(ctx, key);
  if (served?.row.state !== "published") return null;
  const ticket = await ctx.db.get(served.row.ticketId);
  return ticket?.lifecycle === "active" ? served : null;
}

async function servedPage(ctx: QueryCtx, key: string) {
  const shared = await ctx.db.query("ticketPages").withIndex("by_share_key", q => q.eq("shareKey", key)).unique();
  if (shared) return { row: shared, framed: false };
  const view = await ctx.db.query("ticketPageViews").withIndex("by_key", q => q.eq("key", key)).unique();
  if (!view || view.expiresAt <= Date.now()) return null;
  // Access that ended since then ends here too.
  if (view.staffId && (await ctx.db.get(view.staffId))?.status !== "active") return null;
  const row = await ctx.db.get(view.pageId);
  if (!row || view.customerId && !(pageVisible(row, "customer") && await ownsTicket(ctx, view.customerId, view.ticketId))) return null;
  return { row, framed: true };
}

/** The same rule as `readableTicket`, for a customer who is not signed in on this request. */
async function ownsTicket(ctx: QueryCtx, customerId: Id<"customers">, ticketId: Id<"tickets">) {
  return (await ctx.db.get(customerId))?.status === "active" && await readableTicket(ctx, { role: "customer", customerId }, ticketId) !== null;
}

/** Every HTML and asset read rechecks publication, revocation and Ticket lifecycle. */
export async function resolveServedFile(ctx: QueryCtx, shareKey: string, path: string | undefined) {
  const served = await openedPage(ctx, shareKey);
  // The files of a template page are at the page Worker. What Convex keeps of it is its source, for staff only.
  if (!served || served.row.folder) return null;
  const { row, framed } = served;
  if (path === undefined) return { redirect: row.entryPath, framed };
  const file = row.files.find(item => item.path === path);
  return file ? { storageId: file.storageId, contentType: file.contentType, sha256: file.sha256, framed } : null;
}

/** The page Worker's question: may this address open, where are its files, and who may frame it? */
export async function pageView(ctx: QueryCtx, key: string): Promise<PageView | null> {
  const served = await openedPage(ctx, key);
  return served?.row.folder ? { folder: served.row.folder, frames: served.framed ? pageFrames() : [] } : null;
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
 * writes stay on the row until reconciliation records or drops them. A mutation
 * cannot reach R2, so a finished template page is handed to `page_files:clear`.
 */
export async function reclaimPageStorage(ctx: MutationCtx) {
  if (!await mediaCleanupEnabled(ctx)) return 0;
  const now = Date.now();
  const rows = await ctx.db.query("ticketPages").withIndex("by_reclaim", q => q.gte("reclaimAfter", 0).lte("reclaimAfter", now)).take(PAGE_SWEEP_LIMIT);
  for (const row of rows) {
    const terminal = isEnded(row);
    if (terminal && row.folder) {
      // A publish that still runs may be sending files, so its folder waits until that cannot be true.
      const start = row.updatedAt + PAGE_WRITE_WINDOW_MS;
      if (start > now) { await ctx.db.patch(row._id, { reclaimAfter: start }); continue; }
      // Comes back by itself when the action does not finish.
      await ctx.db.patch(row._id, { reclaimAfter: now + PAGE_WRITE_WINDOW_MS, clearingUntil: now + PAGE_WRITE_WINDOW_MS });
      await ctx.scheduler.runAfter(0, internal.page_files.clear, { pageId: row._id });
      continue;
    }
    await deleteStored(ctx, [...row.discarded, ...(terminal ? row.files.flatMap(file => file.storageId ?? []) : [])]);
    await ctx.db.patch(row._id, { discarded: [], ...(terminal ? { files: [] } : {}), reclaimAfter: undefined, updatedAt: now });
  }
  return rows.length;
}

const isEnded = (row: Doc<"ticketPages">) => row.state === "revoked" || row.state === "abandoned";

async function deleteStored(ctx: MutationCtx, ids: Id<"_storage">[]) {
  for (const id of ids) if (await ctx.db.system.get(id)) await ctx.storage.delete(id);
}

/** What `page_files:clear` removes: every name the page could have in R2, stored or not. */
export async function clearablePage(ctx: QueryCtx, pageId: Id<"ticketPages">) {
  const row = await ctx.db.get(pageId);
  if (!row?.folder || !isEnded(row) || row.clearingUntil === undefined) return null;
  return { folder: row.folder, paths: row.manifest.map(file => file.path).filter(path => !isPageSource(path)) };
}

/** R2 is empty now; the source in Convex goes with it. */
export async function finishClearing(ctx: MutationCtx, pageId: Id<"ticketPages">) {
  const row = await ctx.db.get(pageId);
  if (!row || !isEnded(row) || row.clearingUntil === undefined) return;
  await deleteStored(ctx, [...row.discarded, ...row.files.flatMap(file => file.storageId ?? [])]);
  await ctx.db.patch(row._id, { discarded: [], files: [], reclaimAfter: undefined, clearingUntil: undefined, updatedAt: Date.now() });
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
