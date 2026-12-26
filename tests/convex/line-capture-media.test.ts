import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { localLineFixtureToken } from "../../convex/adapters/line";
import { sealLineSecret } from "../../convex/line_crypto";
import { ingestCaptureMediaEvents } from "../../convex/domain/line_media_match";
import { expireStagedMedia, withdrawMediaByMessage } from "../../convex/domain/line_media_retire";
import { listIntakeMediaForStaff } from "../../convex/domain/line_media_staff";
import { claimMediaForStaging, MEDIA_LEASE_MS, recoverStagedMedia } from "../../convex/domain/line_media_staging";
import { MEDIA_WRITE_WINDOW_MS, recordStagedMedia, reserveMediaWrite } from "../../convex/domain/line_media_writes";
import {
  fixtureJpegBytes,
  fixturePngBytes,
  LINE_CAPTURE_MAX_TOTAL_BYTES,
  LINE_CAPTURE_STAGING_TTL_MS,
  sha256Hex,
} from "../../convex/line_capture_media_fetch";
import { storeLineFile } from "../../convex/domain/media_files";
import { LINE_BYTES, LINE_FILE, lineViewPath } from "../../shared/media-pass";
import { checkRequest, signRequest } from "../../shared/signing";
import { identityTest } from "./identity-harness";
import { modules } from "./modules";

const SITE = "http://127.0.0.1:3213";
const WORKER = "http://127.0.0.1:8787";
const SECRET = "test-only-media-files-secret-0123456789";
const LINE_KEY_B64 = btoa("0123456789abcdef0123456789abcdef");
const CHAT_LINE_ID = "Cfixture-group-01";
const SENDER_USER_ID = "Ucustomer-01";
const BASE_TIME = 1_795_656_000_000;

/**
 * A stand-in for the app Worker's `/files`: it checks every signature and body hash
 * and keeps what Convex sends. tests/app_worker.test.ts runs the real Worker.
 */
const bucket = new Map<string, { bytes: Uint8Array<ArrayBuffer>; type: string }>();
const worker = {
  /** Every name it was asked to store, in order. */
  puts: [] as string[],
  /** Every list it was asked to remove. */
  deletes: [] as string[][],
  /** Answers with a status, as a broken Worker would. */
  refuse: (_method: string): number | undefined => undefined,
  /** Runs when bytes arrive, before they are kept. */
  arriving: async (_name: string): Promise<void> => {},
};

function installWorker() {
  bucket.clear();
  worker.puts.length = 0;
  worker.deletes.length = 0;
  worker.refuse = () => undefined;
  worker.arriving = async () => {};
  vi.stubEnv("MEDIA_FILES_URL", WORKER);
  vi.stubEnv("MEDIA_FILES_SECRET", SECRET);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const request = new Request(url, init);
    const { pathname } = new URL(url);
    const put = request.method === "PUT" && url.startsWith(`${WORKER}/files/line/`);
    if (!put && !(request.method === "DELETE" && url === `${WORKER}/files`)) throw new Error(`unexpected request: ${request.method} ${url}`);
    const signed = await checkRequest(SECRET, request);
    const body = new Uint8Array(await request.arrayBuffer());
    if (!signed) return new Response(null, { status: 403 });
    if (await sha256Hex(body) !== signed.sha256) return new Response(null, { status: 422 });
    const status = worker.refuse(request.method);
    if (put) {
      const name = pathname.slice("/files/".length);
      const type = request.headers.get("content-type") ?? "";
      expect(name).toMatch(LINE_FILE);
      expect(["image/png", "image/jpeg"]).toContain(type);
      expect(body.byteLength).toBeGreaterThan(0);
      expect(body.byteLength).toBeLessThanOrEqual(LINE_BYTES);
      await worker.arriving(name);
      worker.puts.push(name);
      if (status) return new Response(null, { status });
      bucket.set(name, { bytes: body, type });
    } else {
      expect(request.headers.get("content-type")).toBe("application/json");
      const names = JSON.parse(new TextDecoder().decode(body)) as string[];
      expect(names.length).toBeLessThanOrEqual(100);
      for (const name of names) expect(name).toMatch(LINE_FILE);
      worker.deletes.push(names);
      if (status) return new Response(null, { status });
      for (const name of names) bucket.delete(name);
    }
    return new Response(null, { status: 204 });
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(BASE_TIME);
  vi.stubEnv("LOCAL_FIXTURES_ENABLED", "true");
  vi.stubEnv("LINE_CAPTURE_ENABLED", "true");
  vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3212");
  vi.stubEnv("CONVEX_SITE_URL", SITE);
  vi.stubEnv("LINE_SECRETS_KEY", LINE_KEY_B64);
  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "false");
  installWorker();
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

async function signWebhook(secret: string, body: string) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(body)));
  return btoa(String.fromCharCode(...mac));
}

async function setupCaptureFixture() {
  const t = identityTest(modules);
  const seed = await t.mutation(internal.seed.install, {});
  const [staff, alice] = seed.sessions;
  const projectId = seed.projects[0].id;
  const secret = "fixture-line-secret-value";
  const joinedAt = BASE_TIME - 60_000;

  const { botId, chatId, webhookSlug, botLineUserId } = await t.run(async ctx => {
    const botLineUserId = "Ufixture-POS";
    const webhookSlug = "fixture-capture-slug";
    const botId = await ctx.db.insert("lineBots", {
      projectId,
      name: "Fixture capture bot",
      locale: "th",
      lineUserId: botLineUserId,
      basicId: "@fixture-pos",
      displayName: "Fixture capture bot",
      webhookSlug,
      secretCipher: await sealLineSecret(secret),
      secretHint: secret.slice(-4),
      tokenCipher: await sealLineSecret(localLineFixtureToken),
      tokenHint: localLineFixtureToken.slice(-4),
      state: "active",
      allowDirectChats: false,
      signatureFailures: 0,
      createdAt: BASE_TIME - 120_000,
      updatedAt: BASE_TIME - 120_000,
    });
    const chatId = await ctx.db.insert("lineChats", {
      botId,
      projectId,
      kind: "group",
      lineChatId: CHAT_LINE_ID,
      name: "Fixture Group",
      state: "active",
      notify: "off",
      allowCreate: true,
      joinedAt,
      lastEventAt: joinedAt,
    });
    return { botId, chatId, webhookSlug, botLineUserId };
  });

  // Enable capture on the project and group as admitted owner/staff.
  await t.raw.withIdentity({ subject: staff }).mutation(api.line_capture.setProjectCapture, { projectId, enabled: true });
  await t.raw.withIdentity({ subject: staff }).mutation(api.line_capture.setChatCapture, { chatId, joinedAt, enabled: true });

  // Advance clock cleanly past opt-in timestamps.
  const now = BASE_TIME + 1_000;
  vi.setSystemTime(now);

  const postWebhook = async (events: unknown[]) => {
    const body = JSON.stringify({ destination: botLineUserId, events });
    const sig = await signWebhook(secret, body);
    return t.raw.fetch(`/line/webhook/${webhookSlug}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-line-signature": sig },
      body,
    });
  };

  const mentionEvent = (messageId: string, text = "@bot POS printer jammed", timestamp = Date.now(), webhookEventId = crypto.randomUUID()) => ({
    type: "message",
    mode: "active",
    webhookEventId,
    timestamp,
    source: { type: "group", groupId: CHAT_LINE_ID, userId: SENDER_USER_ID },
    message: {
      id: messageId,
      type: "text",
      text,
      mention: { mentionees: [{ index: 0, length: 4, type: "user", isSelf: true }] },
    },
  });

  const imageEvent = (
    messageId: string,
    timestamp = Date.now(),
    extra?: { imageSet?: unknown; contentProvider?: { type: string }; fileType?: "image" | "video" | "file" },
    webhookEventId = crypto.randomUUID(),
  ) => ({
    type: "message",
    mode: "active",
    webhookEventId,
    timestamp,
    source: { type: "group", groupId: CHAT_LINE_ID, userId: SENDER_USER_ID },
    message: {
      id: messageId,
      type: extra?.fileType ?? "image",
      contentProvider: extra?.contentProvider ?? { type: "line" },
      ...(extra?.imageSet !== undefined ? { imageSet: extra.imageSet } : {}),
    },
  });

  const unsendEvent = (messageId: string, timestamp = Date.now(), webhookEventId = crypto.randomUUID()) => ({
    type: "unsend",
    mode: "active",
    webhookEventId,
    timestamp,
    source: { type: "group", groupId: CHAT_LINE_ID, userId: SENDER_USER_ID },
    unsend: { messageId },
  });

  /** What the app Worker asks Convex, with its signature and the reader's sign-in. */
  const fetchMedia = async (token: string | null, address: string, secret: string | null = SECRET) => {
    const { pathname, search } = new URL(address, WORKER);
    const path = lineViewPath(pathname.split("/").at(-1)!);
    const headers = {
      ...(secret ? await signRequest(secret, { method: "GET", path }) : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
    return (token ? t.raw.withIdentity({ subject: token }) : t.raw).fetch(`${path}${search}`, { method: "GET", headers });
  };

  /** The bytes a staff member is shown: Convex names the file, the Worker reads it. */
  const shown = async (address: string) => {
    const response = await fetchMedia(staff, address);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    const answer = await response.json() as { key: string };
    expect(Object.keys(answer)).toEqual(["key"]);
    return { key: answer.key, ...bucket.get(answer.key)! };
  };

  const list = (intakeId: Id<"lineCaptureIntakes">) =>
    t.raw.withIdentity({ subject: staff }).query(api.line_capture_media.list, { intakeId });

  const settle = async (advanceMs = 100) => {
    await vi.advanceTimersByTimeAsync(advanceMs);
    await t.raw.finishInProgressScheduledFunctions();
  };

  const allMedia = () => t.run(ctx => ctx.db.query("intakeMedia").collect());
  const allIntakes = () => t.run(ctx => ctx.db.query("lineCaptureIntakes").collect());
  const allBlobs = () => t.run(ctx => ctx.db.system.query("_storage").collect());

  return {
    t, seed, staff, alice, projectId, botId, chatId, joinedAt, now,
    postWebhook, mentionEvent, imageEvent, unsendEvent, fetchMedia, shown, list, settle,
    allMedia, allIntakes, allBlobs,
  };
}

test("signed mention + two screenshots in order (out-of-order imageSet) stage privately and serve bytes only to staff", async () => {
  const f = await setupCaptureFixture();

  // Send mention + 2 screenshots where imageSet index 2 arrives before index 1.
  const res = await f.postWebhook([
    f.mentionEvent("msg-mention-1", "@bot Receipt printer stopped", f.now),
    f.imageEvent("fixture-jpeg-2", f.now + 500, { imageSet: { id: "set-a", index: 2, total: 2 } }),
    f.imageEvent("fixture-png-1", f.now + 1000, { imageSet: { id: "set-a", index: 1, total: 2 } }),
  ]);
  expect(res.status).toBe(200);
  await f.settle();

  const [intake] = await f.allIntakes();
  expect(intake).toBeTruthy();

  const summary = await f.t.raw.withIdentity({ subject: f.staff }).query(api.line_capture_media.list, { intakeId: intake._id });
  expect(summary).toBeTruthy();
  expect(summary!.warnings).toEqual([]);
  expect(summary!.hasWarning).toBe(false);
  expect(summary!.items).toHaveLength(2);
  // Ordered by imageSetIndex [1, 2] regardless of arrival order.
  expect(summary!.items.map(item => [item.index, item.messageId, item.contentType])).toEqual([
    [1, "fixture-png-1", "image/png"],
    [2, "fixture-jpeg-2", "image/jpeg"],
  ]);
  // Addresses are on the app's own host: no storage address, and nothing that names the file.
  for (const item of summary!.items) expect(item.url).toBe(`/l/${item.mediaId}?revision=${intake.revision}`);
  const rows = await f.allMedia();
  for (const row of rows) {
    expect(row.key).toMatch(LINE_FILE);
    expect(row.dropped).toEqual([]);
    expect(row.reclaimAfter).toBeUndefined();
    expect(JSON.stringify(summary)).not.toContain(row.key!.slice("line/".length));
  }
  expect([...bucket.keys()].sort()).toEqual(rows.map(row => row.key!).sort());
  expect(await f.allBlobs()).toHaveLength(0);

  // The Worker is told the name, and reads the raw PNG and JPEG bytes under it.
  const png = await f.shown(summary!.items[0].url!);
  expect([png.type, png.bytes]).toEqual(["image/png", fixturePngBytes()]);
  const jpeg = await f.shown(summary!.items[1].url!);
  expect([jpeg.type, jpeg.bytes]).toEqual(["image/jpeg", fixtureJpegBytes()]);

  const url = summary!.items[0].url!;
  const refused = async (response: Response) => [response.status, (await response.json()).code];
  // Only the Worker may ask, even with a good staff sign-in.
  expect(await refused(await f.fetchMedia(f.staff, url, null))).toEqual([403, "MEDIA_WORKER_ONLY"]);
  expect(await refused(await f.fetchMedia(f.staff, url, "another-secret-another-secret-000000"))).toEqual([403, "MEDIA_WORKER_ONLY"]);
  // A signature is good for one file and for a short time.
  const borrowed = await signRequest(SECRET, { method: "GET", path: lineViewPath(summary!.items[1].mediaId) });
  const old = await signRequest(SECRET, { method: "GET", path: lineViewPath(summary!.items[0].mediaId) }, Date.now() - 61_000);
  for (const headers of [borrowed, old]) {
    const response = await f.t.raw.withIdentity({ subject: f.staff })
      .fetch(lineViewPath(summary!.items[0].mediaId), { headers: { ...headers, Authorization: `Bearer ${f.staff}` } });
    expect(await refused(response)).toEqual([403, "MEDIA_WORKER_ONLY"]);
  }
  // The Worker's signature alone opens nothing.
  expect(await refused(await f.fetchMedia(null, url))).toEqual([401, "AUTH_REQUIRED"]);
  expect((await f.fetchMedia("missing-session", url)).status).toBe(401);
  expect(await refused(await f.fetchMedia(f.alice, url))).toEqual([403, "STAFF_ONLY"]);
  expect(await refused(await f.fetchMedia(f.staff, `/l/${summary!.items[0].mediaId}?revision=999`))).toEqual([409, "MEDIA_REVISION_MISMATCH"]);
  expect(await refused(await f.fetchMedia(f.staff, `/l/${summary!.items[0].mediaId}?revision=0`))).toEqual([400, "INVALID_MEDIA_REQUEST"]);
  expect(await refused(await f.fetchMedia(f.staff, "/l/notarow?revision=1"))).toEqual([404, "MEDIA_UNAVAILABLE"]);

  // A file of another Project than its message never opens.
  const otherRow = summary!.items[0].mediaId as Id<"intakeMedia">;
  await f.t.run(ctx => ctx.db.patch(otherRow, { projectId: f.seed.projects[1].id }));
  expect(await refused(await f.fetchMedia(f.staff, url))).toEqual([404, "MEDIA_UNAVAILABLE"]);
  await f.t.run(ctx => ctx.db.patch(otherRow, { projectId: f.projectId }));
  await f.shown(url);

  // Signing out closes it.
  await f.t.run(async ctx => {
    const session = (await ctx.db.query("sessionAdmissions").withIndex("by_auth_session", q => q.eq("authSessionId", f.staff)).unique())!;
    await ctx.db.patch(session._id, { revokedAt: Date.now() });
  });
  expect(await refused(await f.fetchMedia(f.staff, url))).toEqual([401, "SESSION_EXPIRED"]);
});

test("a screenshot survives another sender's withdrawal and becomes inaccessible after a second matching mention", async () => {
  const f = await setupCaptureFixture();
  const messageId = "fixture-png-shared-window";
  const otherWithdrawal = () => {
    const event = f.unsendEvent(messageId);
    return { ...event, source: { ...event.source, userId: "Uother" } };
  };
  await f.postWebhook([otherWithdrawal(), f.mentionEvent("first", "@bot Printer stalled", f.now),
    f.imageEvent(messageId, f.now + 100)]);
  await f.settle();
  const [intake] = await f.allIntakes();
  const list = () => f.t.raw.withIdentity({ subject: f.staff }).query(api.line_capture_media.list, { intakeId: intake._id });
  const url = (await list())!.items[0].url!;
  await f.postWebhook([otherWithdrawal()]);
  const { key } = await f.shown(url);
  await f.postWebhook([f.mentionEvent("second", "@bot Receipt missing", f.now + 600)]);
  expect((await f.fetchMedia(f.staff, url)).status).toBe(404);
  expect(await list()).toMatchObject({ items: [], warnings: ["MEDIA_MATCH_AMBIGUOUS"] });
  // Hidden on every look; the file stays until the expiry sweep.
  expect((await f.allMedia())[0]).toMatchObject({ key, dropped: [] });
});

/** Drives ingest, claim, reserve and record by hand, without the scheduled download. */
async function manualStaging() {
  const f = await setupCaptureFixture();
  await f.postWebhook([f.mentionEvent("first", "@bot Printer stalled", f.now)]);
  const [first] = await f.allIntakes();
  const ingest = (messageId: string) => f.t.run(async ctx => (await ingestCaptureMediaEvents(ctx, {
    botId: f.botId,
    now: f.now,
    schedule: false,
    events: [{ webhookEventId: `ev-${messageId}`, timestamp: f.now + 100, kind: "group", lineChatId: CHAT_LINE_ID,
      messageId, senderDigest: first.senderDigest, fileType: "image", contentProvider: "line" }],
  }))[0].mediaId);
  type MediaId = Awaited<ReturnType<typeof ingest>>;
  const claim = (mediaId: MediaId) =>
    f.t.run(ctx => claimMediaForStaging(ctx, { mediaId, now: f.now, scheduleRecovery: false }));
  const bytes = fixturePngBytes();
  const sha256 = await sha256Hex(bytes);
  const file = { sha256, size: bytes.byteLength, contentType: "image/png" as const };
  const reserve = (mediaId: MediaId, leaseId: string, size = bytes.byteLength) =>
    f.t.run(ctx => reserveMediaWrite(ctx, { mediaId, leaseId, size, now: f.now }));
  const record = (mediaId: MediaId, leaseId: string, key: string, extra: { now?: number; size?: number } = {}) =>
    f.t.run(ctx => recordStagedMedia(ctx, { mediaId, leaseId, key, width: 16, height: 16, ...file, now: f.now, ...extra }));
  /** Claimed, named and sent, not yet recorded: where a late call starts. */
  const sent = async (messageId: string) => {
    const mediaId = await ingest(messageId);
    const { leaseId } = (await claim(mediaId))!;
    const reservation = await reserve(mediaId, leaseId);
    if (!reservation.ok) throw new Error(reservation.code);
    await storeLineFile(reservation.key, { bytes, ...file });
    return { mediaId, leaseId, key: reservation.key };
  };
  const row = async (mediaId: MediaId) => (await f.t.run(ctx => ctx.db.get(mediaId)))!;

  return { f, intake: first, ingest, claim, reserve, record, sent, row, bytes, file };
}

async function expectAmbiguousWarnings(f: Awaited<ReturnType<typeof setupCaptureFixture>>, mediaIds: string[]) {
  const rows = await f.allMedia();
  for (const id of mediaIds) {
    expect(rows.find(row => row._id === id)).toMatchObject({ state: "warning", warningCode: "MEDIA_MATCH_AMBIGUOUS" });
  }
  const intakes = await f.allIntakes();
  expect(intakes).toHaveLength(2);
  expect(intakes.map(intake => intake.warning)).toEqual(["MEDIA_MATCH_AMBIGUOUS", "MEDIA_MATCH_AMBIGUOUS"]);
  const list = await f.t.raw.withIdentity({ subject: f.staff }).query(api.line_capture_media.list, { intakeId: intakes[0]._id });
  expect(list).toMatchObject({ warnings: ["MEDIA_MATCH_AMBIGUOUS"] });
  expect(list!.items.every(item => !item.url)).toBe(true);
  return rows;
}

test("a second mention before claim leaves a staff warning instead of withdrawing the screenshot", async () => {
  const { f, ingest, claim } = await manualStaging();
  const mediaId = await ingest("fixture-png-claim");
  await f.postWebhook([f.mentionEvent("second", "@bot Receipt missing", f.now + 600)]);
  expect(await claim(mediaId)).toBeNull();
  await expectAmbiguousWarnings(f, [mediaId]);
});

test("a second mention during reservation or settlement keeps bytes private and warns both intakes", async () => {
  const { f, ingest, claim, reserve, record, sent, row } = await manualStaging();
  const atReserve = await ingest("fixture-png-reserve");
  const atRecord = await sent("fixture-png-record");
  const reserveLease = (await claim(atReserve))!.leaseId;

  await f.postWebhook([f.mentionEvent("second", "@bot Receipt missing", f.now + 600)]);

  expect(await reserve(atReserve, "stale-lease")).toEqual({ ok: false, code: "LEASE_EXPIRED" });
  expect(await reserve(atReserve, reserveLease)).toEqual({ ok: false, code: "MEDIA_MATCH_AMBIGUOUS" });
  expect(await record(atRecord.mediaId, atRecord.leaseId, atRecord.key)).toEqual({ settled: false, state: "warning" });

  await expectAmbiguousWarnings(f, [atReserve, atRecord.mediaId]);
  expect(await row(atRecord.mediaId)).toMatchObject({ dropped: [atRecord.key] });
  expect((await row(atRecord.mediaId)).key).toBeUndefined();
  expect((await row(atReserve)).dropped).toEqual([]);
});

test("image-before-text coordinates via bounded durable retry once mention arrives", async () => {
  const f = await setupCaptureFixture();

  // Image arrives FIRST before any mention intake exists.
  const imgRes = await f.postWebhook([f.imageEvent("fixture-png-early", f.now)]);
  expect(imgRes.status).toBe(200);

  const rows = await f.allMedia();
  expect(rows).toHaveLength(1);
  expect(rows[0].state).toBe("unmatched");
  expect(worker.puts).toEqual([]); // No bytes downloaded while unmatched.

  // Text mention arrives 1 second later in a separate webhook.
  await vi.advanceTimersByTimeAsync(1_000);
  const textRes = await f.postWebhook([f.mentionEvent("msg-mention-late", "@bot Screenshot first", f.now + 1_000)]);
  expect(textRes.status).toBe(200);

  // Advance past the 2s bounded retry delay so retryMatch binds and stages the image.
  await f.settle(3_000);

  const [intake] = await f.allIntakes();
  const summary = await f.t.raw.withIdentity({ subject: f.staff }).query(api.line_capture_media.list, { intakeId: intake._id });
  expect(summary!.items).toHaveLength(1);
  expect(summary!.items[0].state).toBe("ready");
  expect(summary!.items[0].messageId).toBe("fixture-png-early");
  expect(summary!.items[0].url).toBeTruthy();

  expect((await f.shown(summary!.items[0].url!)).bytes).toEqual(fixturePngBytes());
});

test("imageSet overflow, malformed imageSetInvalid, PDFs and >2 images mark warnings without silently selecting a subset", async () => {
  const f = await setupCaptureFixture();

  // Case 1: imageSet with total=3 -> IMAGE_SET_OVERFLOW, nothing staged.
  await f.postWebhook([
    f.mentionEvent("msg-overflow", "@bot Too many photos", f.now),
    f.imageEvent("fixture-png-o1", f.now + 100, { imageSet: { id: "set-big", index: 1, total: 3 } }),
    f.imageEvent("fixture-png-o2", f.now + 200, { imageSet: { id: "set-big", index: 2, total: 3 } }),
    f.imageEvent("fixture-png-o3", f.now + 300, { imageSet: { id: "set-big", index: 3, total: 3 } }),
  ]);
  await f.settle();

  const [overflowIntake] = await f.allIntakes();
  expect(overflowIntake.warning).toBe("IMAGE_SET_OVERFLOW");
  const overflowSummary = await f.t.raw.withIdentity({ subject: f.staff }).query(api.line_capture_media.list, { intakeId: overflowIntake._id });
  expect(overflowSummary!.warnings).toContain("IMAGE_SET_OVERFLOW");
  expect(overflowSummary!.items.filter(item => item.url)).toEqual([]);
  expect((await f.allMedia()).filter(row => row.key)).toEqual([]);

  // Case 2: Malformed upstream imageSet (Claude parser sets imageSetInvalid: true) -> IMAGE_SET_METADATA_INCOMPLETE.
  const tBadSet = f.now + 5 * 60_000;
  vi.setSystemTime(tBadSet);
  await f.postWebhook([
    f.mentionEvent("msg-badset", "@bot Broken set metadata", tBadSet),
    f.imageEvent("fixture-png-badset", tBadSet + 100, { imageSet: { id: "set-broken", index: 0, total: 2 } }),
  ]);
  await f.settle();

  const badSetIntake = (await f.allIntakes()).find(row => row.messageId === "msg-badset")!;
  expect(badSetIntake.warning).toBe("IMAGE_SET_METADATA_INCOMPLETE");
  const badSetSummary = await f.t.raw.withIdentity({ subject: f.staff }).query(api.line_capture_media.list, { intakeId: badSetIntake._id });
  expect(badSetSummary!.warnings).toContain("IMAGE_SET_METADATA_INCOMPLETE");
  expect(badSetSummary!.items.filter(item => item.url)).toEqual([]);

  // Case 3: PDF file message + video + external image -> visible warnings, nothing sent.
  const sentBefore = worker.puts.length;
  const t2 = tBadSet + 10 * 60_000;
  vi.setSystemTime(t2);
  await f.postWebhook([
    f.mentionEvent("msg-files", "@bot Attached PDF and video", t2),
    f.imageEvent("fixture-file-1", t2 + 100, { fileType: "file" }),
    f.imageEvent("fixture-video-1", t2 + 200, { fileType: "video" }),
    f.imageEvent("fixture-ext-1", t2 + 300, { contentProvider: { type: "external" } }),
  ]);
  await f.settle();

  const filesIntake = (await f.allIntakes()).find(row => row.messageId === "msg-files")!;
  const filesSummary = await f.t.raw.withIdentity({ subject: f.staff }).query(api.line_capture_media.list, { intakeId: filesIntake._id });
  expect(filesSummary!.warnings.sort()).toEqual([
    "MEDIA_EXTERNAL_UNSUPPORTED",
    "UNSUPPORTED_FILE_PDF",
    "UNSUPPORTED_MEDIA_TYPE",
  ]);
  expect(worker.puts).toHaveLength(sentBefore);

  // Case 4: 3rd standalone image after 2 staged images blocks all 3 (no silent subsetting) and drops the prior files.
  const t3 = t2 + 10 * 60_000;
  vi.setSystemTime(t3);
  await f.postWebhook([
    f.mentionEvent("msg-three", "@bot Three standalone images", t3),
    f.imageEvent("fixture-png-s1", t3 + 100),
    f.imageEvent("fixture-png-s2", t3 + 200),
  ]);
  await f.settle();

  const threeIntake = (await f.allIntakes()).find(row => row.messageId === "msg-three")!;
  expect((await f.t.raw.withIdentity({ subject: f.staff }).query(api.line_capture_media.list, { intakeId: threeIntake._id }))!.items.filter(i => i.url)).toHaveLength(2);

  const stagedKeys = (await f.allMedia()).filter(row => row.intakeId === threeIntake._id).map(row => row.key!);
  expect(stagedKeys).toHaveLength(2);

  await f.postWebhook([f.imageEvent("fixture-png-s3", t3 + 300)]);
  await f.settle();

  const afterThird = await f.t.raw.withIdentity({ subject: f.staff }).query(api.line_capture_media.list, { intakeId: threeIntake._id });
  expect(afterThird!.warnings).toContain("MEDIA_COUNT_LIMIT_EXCEEDED");
  expect(afterThird!.items.filter(i => i.url)).toEqual([]);
  const blocked = (await f.allMedia()).filter(row => row.intakeId === threeIntake._id);
  expect(blocked.filter(row => row.key)).toEqual([]);
  expect(blocked.flatMap(row => row.dropped)).toEqual(expect.arrayContaining(stagedKeys));
  expect(await f.allBlobs()).toHaveLength(0);
});

test("linked screenshots obey 24h expiry and unsend hides them immediately, with cleanup off", async () => {
  const f = await setupCaptureFixture();

  await f.postWebhook([
    f.mentionEvent("msg-life", "@bot Screen flicker", f.now),
    f.imageEvent("fixture-png-keep", f.now + 100),
    f.imageEvent("fixture-jpeg-unsend", f.now + 200),
  ]);
  await f.settle();

  const [intake] = await f.allIntakes();
  // Link the intake to a new Ticket.
  await f.t.raw.withIdentity({ subject: f.staff }).mutation(api.line_capture.finish, {
    intakeId: intake._id,
    expectedRevision: intake.revision,
    operation: { type: "create", title: "Screen flicker", description: "Captured from LINE" },
  });

  // Linked intake still shows private staged screenshots within 24h.
  const linkedSummary = await f.list(intake._id);
  expect(linkedSummary!.items).toHaveLength(2);
  const keepItem = linkedSummary!.items.find(i => i.messageId === "fixture-png-keep")!;
  const unsendItem = linkedSummary!.items.find(i => i.messageId === "fixture-jpeg-unsend")!;
  const keep = await f.shown(keepItem.url!);
  const unsent = await f.shown(unsendItem.url!);

  // Unsend arrives AFTER fetch (recorded in lineCaptureUnsends): hidden IMMEDIATELY before cleanup.
  await f.postWebhook([f.unsendEvent("fixture-jpeg-unsend", f.now + 500)]);
  const unsentResp = await f.fetchMedia(f.staff, unsendItem.url!);
  expect([unsentResp.status, (await unsentResp.json()).code]).toEqual([410, "MEDIA_WITHDRAWN"]);
  expect((await f.list(intake._id))!.items.map(i => i.messageId)).toEqual(["fixture-png-keep"]);
  // The sweep moves the unsent file's name to the ones to remove, before its time.
  await f.t.run(ctx => expireStagedMedia(ctx, { now: f.now + 1_000 }));
  const unsentRow = (await f.allMedia()).find(row => row.messageId === "fixture-jpeg-unsend")!;
  expect([unsentRow.state, unsentRow.key, unsentRow.dropped]).toEqual(["withdrawn", undefined, [unsent.key]]);

  // Advance past 24h staging expiry: linked screenshot is IMMEDIATELY hidden even with cleanup off.
  vi.setSystemTime(f.now + LINE_CAPTURE_STAGING_TTL_MS + 1_000);
  const expiredResp = await f.fetchMedia(f.staff, keepItem.url!);
  expect([expiredResp.status, (await expiredResp.json()).code]).toEqual([410, "MEDIA_EXPIRED"]);
  expect(await f.list(intake._id)).toBeNull();

  // Expire sweep drops the files from view without removing them.
  const expiredStats = await f.t.run(ctx => expireStagedMedia(ctx, { now: f.now + LINE_CAPTURE_STAGING_TTL_MS + 2_000 }));
  expect(expiredStats.expired).toBeGreaterThanOrEqual(1);
  expect(await f.t.mutation(internal.line_capture_media.reclaim, {})).toBe(0);
  await f.settle();
  const after = await f.allMedia();
  expect(after.filter(row => row.key)).toEqual([]);
  expect(after.flatMap(row => row.dropped).sort()).toEqual([keep.key, unsent.key].sort());
  expect(worker.deletes).toEqual([]);
  expect([...bucket.keys()].sort()).toEqual([keep.key, unsent.key].sort());
});

test("withdrawing a message's intake answers 410 and drops the file", async () => {
  const f = await setupCaptureFixture();
  await f.postWebhook([f.mentionEvent("msg-take", "@bot Wrong screen", f.now), f.imageEvent("fixture-png-take", f.now + 100)]);
  await f.settle();
  const [intake] = await f.allIntakes();
  const url = (await f.list(intake._id))!.items[0].url!;
  const { key } = await f.shown(url);

  await f.t.mutation(internal.line_capture_media.withdrawForIntake, { intakeId: intake._id });
  const response = await f.fetchMedia(f.staff, url);
  expect([response.status, (await response.json()).code]).toEqual([410, "MEDIA_WITHDRAWN"]);
  const [row] = await f.allMedia();
  expect([row.state, row.key, row.dropped]).toEqual(["withdrawn", undefined, [key]]);
});

test("the name is on the row before the bytes are sent", async () => {
  const f = await setupCaptureFixture();
  const seen: unknown[] = [];
  worker.arriving = async name => {
    const [row] = await f.allMedia();
    seen.push({ name, state: row.state, key: row.key, dropped: row.dropped, reclaimAfter: row.reclaimAfter });
  };
  await f.postWebhook([f.mentionEvent("msg-name", "@bot Printer", f.now), f.imageEvent("fixture-png-name", f.now + 100)]);
  await f.settle();

  const [row] = await f.allMedia();
  expect(seen).toEqual([{ name: row.key, state: "staging", key: undefined, dropped: [row.key], reclaimAfter: expect.any(Number) }]);
  // Cleanup waits until the file can no longer arrive.
  expect((seen[0] as { reclaimAfter: number }).reclaimAfter).toBeGreaterThanOrEqual(f.now + MEDIA_WRITE_WINDOW_MS);
  expect(row).toMatchObject({ state: "ready", dropped: [] });
  expect(row.reclaimAfter).toBeUndefined();
});

test("a store that fails once is retried under a new name and then succeeds", async () => {
  const f = await setupCaptureFixture();
  let failures = 1;
  worker.refuse = method => method === "PUT" && failures-- > 0 ? 422 : undefined;
  await f.postWebhook([f.mentionEvent("msg-retry", "@bot Printer", f.now), f.imageEvent("fixture-png-retry", f.now + 100)]);
  await f.settle();
  expect((await f.allMedia())[0]).toMatchObject({ state: "pending", attempt: 1 });
  await f.settle(6_000);

  const [row] = await f.allMedia();
  expect(worker.puts).toHaveLength(2);
  expect(row).toMatchObject({ state: "ready", attempt: 2, key: worker.puts[1], dropped: [worker.puts[0]] });
  expect(worker.puts[1]).not.toBe(worker.puts[0]);
  const [intake] = await f.allIntakes();
  expect((await f.shown((await f.list(intake._id))!.items[0].url!)).bytes).toEqual(fixturePngBytes());
  expect(await f.allBlobs()).toHaveLength(0);
});

test("a store that keeps failing leaves a staff warning and every name to remove", async () => {
  const f = await setupCaptureFixture();
  worker.refuse = method => method === "PUT" ? 422 : undefined;
  await f.postWebhook([f.mentionEvent("msg-down", "@bot Printer", f.now), f.imageEvent("fixture-png-down", f.now + 100)]);
  await f.settle();
  await f.settle(6_000);

  const [row] = await f.allMedia();
  expect(row).toMatchObject({ state: "warning", warningCode: "MEDIA_DOWNLOAD_UNAVAILABLE", dropped: worker.puts });
  expect(row.key).toBeUndefined();
  expect(worker.puts).toHaveLength(2);
  const [intake] = await f.allIntakes();
  expect(await f.list(intake._id)).toMatchObject({ warnings: ["MEDIA_DOWNLOAD_UNAVAILABLE"] });
});

test("a crash after sending leaves the name to remove, and the retry never takes it back", async () => {
  const { f, sent, row } = await manualStaging();
  const crashed = await sent("fixture-png-crash");
  expect(await row(crashed.mediaId)).toMatchObject({ state: "staging", dropped: [crashed.key] });
  expect((await row(crashed.mediaId)).key).toBeUndefined();

  const later = f.now + MEDIA_LEASE_MS + 1_000;
  vi.setSystemTime(later);
  expect(await f.t.run(ctx => recoverStagedMedia(ctx, { now: later }))).toMatchObject({ staged: 1 });
  await f.settle();
  const ready = await row(crashed.mediaId);
  expect(ready).toMatchObject({ state: "ready", dropped: [crashed.key] });
  expect(ready.key).not.toBe(crashed.key);

  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "true");
  vi.setSystemTime(later + MEDIA_WRITE_WINDOW_MS + 1_000);
  await f.t.mutation(internal.line_capture_media.reclaim, {});
  await f.settle();
  expect(worker.deletes).toEqual([[crashed.key]]);
  expect([...bucket.keys()]).toEqual([ready.key]);
  expect(await row(crashed.mediaId)).toMatchObject({ key: ready.key, dropped: [] });
  expect((await row(crashed.mediaId)).reclaimAfter).toBeUndefined();
});

test("cleanup removes only dropped names, after their time, when it is on and nothing is held", async () => {
  const { f, sent, record, row } = await manualStaging();
  const kept = await sent("fixture-png-kept");
  expect(await record(kept.mediaId, kept.leaseId, kept.key)).toEqual({ settled: true, state: "ready" });
  const late = await sent("fixture-png-gone");
  const reclaim = async () => {
    const rows = await f.t.mutation(internal.line_capture_media.reclaim, {});
    await f.settle();
    return rows;
  };
  const due = f.now + MEDIA_WRITE_WINDOW_MS + 1_000;

  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "true");
  vi.setSystemTime(f.now + MEDIA_WRITE_WINDOW_MS - 1_000); // It could still arrive.
  expect(await reclaim()).toBe(0);
  vi.setSystemTime(due);
  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "false");
  expect(await reclaim()).toBe(0);
  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "true");
  vi.stubEnv("TICKET_RETENTION_HOLD", "true");
  expect(await reclaim()).toBe(0);
  expect(worker.deletes).toEqual([]);
  expect(bucket.size).toBe(2);
  expect((await row(late.mediaId)).dropped).toEqual([late.key]);

  vi.stubEnv("TICKET_RETENTION_HOLD", "false");
  expect(await reclaim()).toBe(1);
  expect(worker.deletes).toEqual([[late.key]]);
  expect([...bucket.keys()]).toEqual([kept.key]);
  expect(await row(late.mediaId)).toMatchObject({ dropped: [] });
  expect((await row(late.mediaId)).reclaimAfter).toBeUndefined();
  expect(await row(kept.mediaId)).toMatchObject({ state: "ready", key: kept.key });
  expect(await reclaim()).toBe(0);
});

test("a clear that fails is tried again later", async () => {
  const { f, sent, row } = await manualStaging();
  const late = await sent("fixture-png-stuck");
  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "true");
  const due = f.now + MEDIA_WRITE_WINDOW_MS + 1_000;
  vi.setSystemTime(due);
  worker.refuse = method => method === "DELETE" ? 400 : undefined;
  expect(await f.t.mutation(internal.line_capture_media.reclaim, {})).toBe(1);
  await f.settle();
  expect(worker.deletes).toEqual([[late.key]]);
  expect(bucket.has(late.key)).toBe(true);
  expect(await row(late.mediaId)).toMatchObject({ dropped: [late.key] });
  expect((await row(late.mediaId)).reclaimAfter).toBeGreaterThanOrEqual(due + MEDIA_WRITE_WINDOW_MS);
  expect(await f.t.mutation(internal.line_capture_media.reclaim, {})).toBe(0);

  worker.refuse = () => undefined;
  vi.setSystemTime(due + MEDIA_WRITE_WINDOW_MS + 1_000);
  expect(await f.t.mutation(internal.line_capture_media.reclaim, {})).toBe(1);
  await f.settle();
  expect(bucket.size).toBe(0);
  expect(await row(late.mediaId)).toMatchObject({ dropped: [] });
});

test("a file recorded after its lease, its time or its authority ended is never shown", async () => {
  const { f, sent, record, row } = await manualStaging();
  const refusedAs = async (file: Awaited<ReturnType<typeof sent>>, state: string, extra: { now?: number } = {}) => {
    expect(await record(file.mediaId, file.leaseId, file.key, extra)).toEqual({ settled: false, state });
    const after = await row(file.mediaId);
    expect([after.state, after.key, after.dropped]).toEqual([state, undefined, [file.key]]);
  };

  const unsent = await sent("fixture-png-unsent");
  await f.postWebhook([f.unsendEvent("fixture-png-unsent", f.now + 500)]);
  await refusedAs(unsent, "withdrawn");

  const lost = await sent("fixture-png-late");
  await refusedAs(lost, "staging", { now: f.now + MEDIA_LEASE_MS + 5_000 });
  await f.t.run(ctx => ctx.db.patch(lost.mediaId, { leaseId: "newer-lease" }));
  await refusedAs(lost, "staging");

  const expired = await sent("fixture-png-expired");
  await f.t.run(ctx => ctx.db.patch(expired.mediaId, { expiresAt: f.now }));
  await refusedAs(expired, "expired");

  const left = await sent("fixture-png-left");
  await f.t.run(ctx => ctx.db.patch(f.chatId, { state: "left", leftAt: f.now + 500 }));
  await refusedAs(left, "staging");
});

test("only a name made for the row can be recorded, and recording twice changes nothing", async () => {
  const { f, sent, record, row, reserve } = await manualStaging();
  const file = await sent("fixture-png-once");
  const other = await sent("fixture-png-other");
  for (const key of ["line/" + "0".repeat(32), other.key]) {
    expect(await record(file.mediaId, file.leaseId, key)).toEqual({ settled: false, state: "staging" });
  }
  expect(await reserve(file.mediaId, file.leaseId, 0)).toEqual({ ok: false, code: "MEDIA_MALFORMED" });
  expect((await row(file.mediaId)).dropped).toEqual([file.key]);
  expect(await record(file.mediaId, file.leaseId, file.key)).toEqual({ settled: true, state: "ready" });
  const ready = await row(file.mediaId);
  expect(await record(file.mediaId, file.leaseId, file.key)).toEqual({ settled: true, state: "ready" });
  expect(await row(file.mediaId)).toEqual(ready);
  expect(await f.allBlobs()).toHaveLength(0);
});

test.each(["reservation", "settlement"] as const)("going over 8 MiB at %s blocks every file of the message", async when => {
  const { f, intake, sent, record, reserve, claim, ingest, row } = await manualStaging();
  const first = await sent("fixture-png-first");
  await record(first.mediaId, first.leaseId, first.key);
  let second: Id<"intakeMedia">;
  const dropped: string[] = [];
  if (when === "reservation") {
    second = await ingest("fixture-png-second");
    const { leaseId } = (await claim(second))!;
    // Together with the first file this is over the budget.
    expect(await reserve(second, leaseId, LINE_CAPTURE_MAX_TOTAL_BYTES)).toEqual({ ok: false, code: "MEDIA_SIZE_LIMIT_EXCEEDED" });
  } else {
    const file = await sent("fixture-png-second");
    second = file.mediaId;
    dropped.push(file.key);
    expect(await record(second, file.leaseId, file.key, { size: LINE_CAPTURE_MAX_TOTAL_BYTES })).toEqual({ settled: false, state: "warning" });
  }

  const after = await f.t.run(ctx => listIntakeMediaForStaff(ctx, { intakeId: intake._id, now: f.now }));
  expect(after!.warnings).toContain("MEDIA_SIZE_LIMIT_EXCEEDED");
  expect(after!.items.filter(item => item.url)).toEqual([]);
  expect(await row(first.mediaId)).toMatchObject({ state: "warning", dropped: [first.key] });
  expect(await row(second)).toMatchObject({ state: "warning", dropped });
  expect((await row(second)).key).toBeUndefined();
});

test("a withdrawn message frees its share of the 8 MiB", async () => {
  const { f, sent, record, reserve, claim, ingest } = await manualStaging();
  const first = await sent("fixture-png-freed");
  await record(first.mediaId, first.leaseId, first.key);
  await f.t.run(ctx => withdrawMediaByMessage(ctx, { botId: f.botId, messageId: "fixture-png-freed", now: f.now }));
  const next = await ingest("fixture-png-next");
  const { leaseId } = (await claim(next))!;
  expect(await reserve(next, leaseId, LINE_CAPTURE_MAX_TOTAL_BYTES)).toMatchObject({ ok: true });
});

test("bot leave and Project archive immediately hide staged media bytes", async () => {
  const f = await setupCaptureFixture();

  await f.postWebhook([
    f.mentionEvent("msg-arch", "@bot Printer offline", f.now),
    f.imageEvent("fixture-png-arch", f.now + 100),
  ]);
  await f.settle();

  const [intake] = await f.allIntakes();
  const summary = await f.t.raw.withIdentity({ subject: f.staff }).query(api.line_capture_media.list, { intakeId: intake._id });
  const url = summary!.items[0].url!;
  await f.shown(url);

  // Bot leave hides bytes immediately.
  await f.t.run(ctx => ctx.db.patch(f.chatId, { state: "left", leftAt: f.now + 500 }));
  expect((await f.fetchMedia(f.staff, url)).status).toBe(404);
  expect(await f.t.raw.withIdentity({ subject: f.staff }).query(api.line_capture_media.list, { intakeId: intake._id })).toBeNull();

  // Restore chat, then archive Project -> bytes hidden immediately.
  await f.t.run(ctx => ctx.db.patch(f.chatId, { state: "active", leftAt: undefined }));
  await f.shown(url);

  await f.t.run(ctx => ctx.db.patch(f.projectId, { archivedAt: f.now + 1_000 }));
  expect((await f.fetchMedia(f.staff, url)).status).toBe(404);
});
