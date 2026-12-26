import { fixtures, identityTest, whoami } from "./identity-harness";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { api, internal } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import { MEDIA_KEY, mediaAddress, readGrant } from "../../shared/media-pass";
import { signRequest } from "../../shared/signing";
import { definitiveUploadRejection, reconcileUploadWrite } from "../../shared/upload-receipt";
import { MEDIA_ENV, sentMedia } from "./media-fixture";
import { modules } from "./modules";

const HOUR = 60 * 60_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubEnv("LOCAL_FIXTURES_ENABLED", "true");
  vi.stubEnv("CONVEX_CLOUD_URL", "http://127.0.0.1:3212");
  vi.stubEnv("MEDIA_CLEANUP_ENABLED", "true");
  for (const [name, value] of Object.entries(MEDIA_ENV)) vi.stubEnv(name, value);
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); });

async function fixture() {
  const t = identityTest(modules);
  const seed = await t.mutation(internal.seed.install, {});
  const [staff, alice, bob] = seed.sessions;
  const file = { name: "fixture.png", size: 1, type: "image/png" };
  const intent = (requestId = "original-media-request", token = alice, files = [file]) =>
    t.mutation(api.uploads.createUploadIntent, { token, idempotencyKey: requestId, files });
  type Handle = Awaited<ReturnType<typeof intent>>;
  async function snapshot() {
    return await t.run(async ctx => ({
      assets: await ctx.db.query("mediaAssets").collect(), jobs: await ctx.db.query("mediaJobs").collect(),
      intents: await ctx.db.query("uploadIntents").collect(), tickets: await ctx.db.query("tickets").collect(),
      receipts: await ctx.db.query("ticketRequests").collect(), events: await ctx.db.query("ticketEvents").collect(),
      totals: await ctx.db.query("ticketTotals").collect(),
    }));
  }
  const create = async (handle: Handle, { token = alice, media, requestId = "original-media-request" }:
    { token?: string; media?: { key: string; receipt: string }[]; requestId?: string } = {}) => t.mutation(api.tickets.createTicket, {
    token, projectId: seed.projects[0].id, requestId, title: "Media Ticket", description: "", media: media ?? await sentMedia(handle),
    uploadIntentId: handle.intentId, uploadIntentSecret: handle.secret,
  });
  const cancel = (handle: Handle, token = alice) => t.mutation(api.uploads.cancelUploadIntent, { token, intentId: handle.intentId, secret: handle.secret });
  return { t, seed, staff, alice, bob, file, intent, snapshot, create, cancel };
}

test("an upload names each file before it is sent, with the right to send exactly that file", async () => {
  const { intent, snapshot, file } = await fixture();
  const files = [file, { name: "clip.mp4", size: 5_000_000, type: "video/mp4" }];
  const handle = await intent("original-media-request", undefined, files);
  expect(handle).toMatchObject({ resumed: false, host: MEDIA_ENV.MEDIA_FILES_URL, files });
  const state = await snapshot();
  expect(state.assets).toMatchObject(handle.files.map(({ key }) => ({ key, intentId: handle.intentId, lifecycle: "pending" })));
  expect(new Set(handle.files.map(({ key }) => key)).size).toBe(2);
  const [{ expiresAt }] = state.intents;
  expect(expiresAt - state.intents[0].createdAt).toBeLessThanOrEqual(HOUR);
  for (const sent of handle.files) {
    expect(sent.key).toMatch(MEDIA_KEY);
    expect(sent).not.toHaveProperty("receipt");
    const grant = await readGrant(MEDIA_ENV.MEDIA_FILES_SECRET, "grant" in sent ? sent.grant as string : null);
    expect(grant).toEqual({ key: sent.key, size: sent.size, type: sent.type, until: Math.floor(expiresAt / 1000) });
  }
});

test("an empty or malformed request and missing storage settings leave nothing behind", async () => {
  const { intent, snapshot, file } = await fixture();
  await expect(intent("empty-media-request", undefined, [])).rejects.toThrow("INVALID_UPLOAD_REQUEST");
  await expect(intent("short")).rejects.toThrow("INVALID_UPLOAD_REQUEST");
  await expect(intent("too-many-pictures", undefined, Array.from({ length: 11 }, () => file))).rejects.toThrow("MEDIA_LIMIT_EXCEEDED");
  vi.stubEnv("MEDIA_FILES_SECRET", "");
  await expect(intent()).rejects.toThrow("MEDIA_STORAGE_NOT_CONFIGURED");
  expect(await snapshot()).toMatchObject({ intents: [], assets: [] });
});

test("a Ticket takes files only with the Worker's receipt for every one of this upload's keys", async () => {
  const { intent, snapshot, create, file } = await fixture();
  const handle = await intent("original-media-request", undefined, [file, { ...file, name: "second.png" }]);
  const other = await intent("other-media-request");
  const [first, second] = await sentMedia(handle);
  const [foreign] = await sentMedia(other);
  const before = await snapshot();
  for (const [media, code] of [
    [[first, { ...second, receipt: "A".repeat(43) }], "UPLOAD_VERIFICATION_FAILED"],
    [[first, { ...second, receipt: "" }], "UPLOAD_VERIFICATION_FAILED"],
    [[{ ...first, receipt: second.receipt }, { ...second, receipt: first.receipt }], "UPLOAD_VERIFICATION_FAILED"],
    [[first, { ...second, receipt: foreign.receipt }], "UPLOAD_VERIFICATION_FAILED"],
    [[first, first], "UPLOAD_VERIFICATION_FAILED"],
    [[first, foreign], "MEDIA_OWNERSHIP_CONFLICT"],
    [[first], "UPLOAD_INCOMPLETE"],
    [[first, second, foreign], "UPLOAD_INCOMPLETE"],
    [[], "UPLOAD_INCOMPLETE"],
  ] as const) {
    await expect(create(handle, { media: [...media] })).rejects.toThrow(code);
    expect(await snapshot()).toEqual(before);
  }
  // What a file is was fixed before it was sent: a client cannot say otherwise.
  await expect(create(handle, { media: [{ ...first, name: "changed.png" } as typeof first, second] })).rejects.toThrow();
  expect(await snapshot()).toEqual(before);
  const id = await create(handle, { media: [first, second] });
  expect((await snapshot()).tickets.find(row => row._id === id)?.media).toEqual(handle.files.map(({ key, name, size, type }) => ({ key, name, size, type })));
});

test("another person cannot use or cancel an upload, even with its secret and receipts", async () => {
  const { t, staff, alice, bob, intent, snapshot, create, cancel, seed } = await fixture();
  const handle = await intent();
  const staffHandle = await intent("staff-media-request", staff);
  const otherStaff = (await t.mutation(fixtures.staff, { email: "other@fixture.test", role: "staff" })).session;
  const sameProject = (await t.mutation(fixtures.customer, { username: "carolfixture", projectIds: [seed.projects[0].id] })).session;
  const before = await snapshot();
  for (const [upload, token] of [[handle, bob], [handle, sameProject], [handle, staff], [staffHandle, alice], [staffHandle, otherStaff]] as const) {
    await expect(cancel(upload, token)).rejects.toThrow("UPLOAD_INTENT_NOT_FOUND");
    await expect(create(upload, { token, requestId: "foreign-upload-request" })).rejects.toThrow();
  }
  await expect(create(handle, { token: sameProject })).rejects.toThrow("UPLOAD_INTENT_NOT_FOUND");
  await expect(create({ ...handle, secret: "wrong" })).rejects.toThrow("UPLOAD_INTENT_NOT_FOUND");
  await expect(create(handle, { token: "missing" })).rejects.toThrow("SESSION_EXPIRED");
  expect(await snapshot()).toEqual(before);
});

test("replays before and after attachment neither duplicate nor reserve deletion, and answer with receipts", async () => {
  const { intent, create, cancel, snapshot } = await fixture();
  const handle = await intent();
  const again = await intent();
  expect(again).toMatchObject({ intentId: handle.intentId, secret: handle.secret, resumed: true, files: [{ key: handle.files[0].key }] });
  expect((await snapshot()).assets).toHaveLength(1);
  const id = await create(handle);
  const before = await snapshot();
  const used = await intent();
  expect(used).toMatchObject({ intentId: handle.intentId, ticketId: id, resumed: true,
    files: [{ key: handle.files[0].key, receipt: (await sentMedia(handle))[0].receipt }] });
  expect(used.files[0]).not.toHaveProperty("grant");
  expect(await create(used)).toBe(id);
  expect(await cancel(handle)).toEqual({ state: "completed", jobIds: [] });
  expect(await snapshot()).toEqual(before);
  expect(before.assets).toMatchObject([{ key: handle.files[0].key, ticketId: id, lifecycle: "attached" }]);
  expect(before.jobs).toEqual([]);
});

test("a used upload cannot fill another Ticket, and a reserved file cannot be attached", async () => {
  const { t, staff, intent, create, snapshot, seed } = await fixture();
  const handle = await intent("staff-media-request", staff);
  await create(handle, { token: staff });
  const before = await snapshot();
  await expect(t.mutation(api.tickets.attachTicketMedia, {
    token: staff, id: seed.tickets[0], requestId: "different-ticket-attachment", expectedVersion: 0,
    media: await sentMedia(handle), uploadIntentId: handle.intentId, uploadIntentSecret: handle.secret,
  })).rejects.toThrow("UPLOAD_INTENT_INVALID");
  expect(await snapshot()).toEqual(before);

  const reserved = await intent("reserved-media-request");
  const asset = (await snapshot()).assets.find(row => row.intentId === reserved.intentId)!;
  await t.run(ctx => ctx.db.patch(asset._id, { lifecycle: "deleting" }));
  const deleting = await snapshot();
  await expect(create(reserved, { requestId: "reserved-ticket-request" })).rejects.toThrow("MEDIA_NOT_ATTACHABLE");
  expect(await snapshot()).toEqual(deleting);
});

test("attaching past what a Ticket holds changes nothing", async () => {
  const { t, staff, intent, create, snapshot, file } = await fixture();
  const full = await intent("full-ticket-request", staff, Array.from({ length: 10 }, () => file));
  const id = await create(full, { token: staff, requestId: "full-ticket-request" });
  const extra = await intent("extra-file-request", staff);
  const before = await snapshot();
  await expect(t.mutation(api.tickets.attachTicketMedia, {
    token: staff, id, requestId: "extra-file-request", expectedVersion: 0,
    media: await sentMedia(extra), uploadIntentId: extra.intentId, uploadIntentSecret: extra.secret,
  })).rejects.toThrow("MEDIA_LIMIT_EXCEEDED");
  expect(await snapshot()).toEqual(before);
});

test("cancel reserves every file of an unused upload once, and a retry then starts a new one", async () => {
  const { intent, cancel, create, snapshot, file } = await fixture();
  const handle = await intent("original-media-request", undefined, [file, file]);
  const queued = await cancel(handle);
  expect(queued).toMatchObject({ state: "queued", jobIds: [expect.any(String), expect.any(String)] });
  const reserved = await snapshot();
  expect(reserved.assets).toMatchObject(handle.files.map(({ key }, index) => ({ key, lifecycle: "deleting", jobId: queued.jobIds[index] })));
  expect(reserved.jobs).toMatchObject(handle.files.map(({ key }) => ({ kind: "cancellation", keys: [key], state: "pending" })));
  expect(await cancel(handle)).toEqual(queued);
  expect(await snapshot()).toEqual(reserved);
  await expect(create(handle)).rejects.toThrow("UPLOAD_INTENT_INVALID");
  // Nothing was put on a Ticket, so the same request may now name other files.
  const corrected = await intent("original-media-request", undefined, [{ ...file, name: "corrected.png" }]);
  expect(corrected.intentId).not.toBe(handle.intentId);
  expect(handle.files.map(({ key }) => key)).not.toContain(corrected.files[0].key);
});

test("the same request with other files is refused, before and after attachment", async () => {
  const { intent, create, file } = await fixture();
  const handle = await intent();
  const changed = () => intent("original-media-request", undefined, [{ ...file, size: 2 }]);
  await expect(changed()).rejects.toThrow("UPLOAD_REQUEST_CONFLICT");
  await create(handle);
  await expect(changed()).rejects.toThrow("UPLOAD_REQUEST_CONFLICT");
});

test("an expired upload cannot be attached; an attached one is still replayed", async () => {
  const { t, intent, create, snapshot } = await fixture();
  const expired = await intent();
  await t.run(ctx => ctx.db.patch(expired.intentId, { expiresAt: Date.now() }));
  await expect(create(expired)).rejects.toThrow("UPLOAD_INTENT_INVALID");
  const fresh = await intent();
  expect(fresh).toMatchObject({ resumed: false });
  expect(fresh.intentId).not.toBe(expired.intentId);
  const id = await create(fresh);
  await t.run(ctx => ctx.db.patch(fresh.intentId, { expiresAt: Date.now() - 1 }));
  const before = await snapshot();
  expect(await intent()).toMatchObject({ intentId: fresh.intentId, ticketId: id });
  expect(await create(fresh)).toBe(id);
  expect(await snapshot()).toEqual(before);
});

test("retrying an upload near its deadline gives it the full time again", async () => {
  const { t, intent, create } = await fixture();
  const handle = await intent();
  vi.setSystemTime(Date.now() + HOUR - 1_000);
  const retried = await intent();
  expect(retried.intentId).toBe(handle.intentId);
  expect((await t.run(ctx => ctx.db.get(handle.intentId)))!.expiresAt).toBeGreaterThanOrEqual(Date.now() + HOUR);
  vi.setSystemTime(Date.now() + HOUR - 1_000);
  expect(await create(retried)).toBeTruthy();
});

test("unused uploads of one person may take 1 GiB an hour together", async () => {
  const { intent } = await fixture();
  const videos = [0, 1, 2].map(index => ({ name: `clip-${index}.mp4`, size: 64 * 1024 * 1024, type: "video/mp4" }));
  const start = (index: number) => intent(`large-media-request-${index}`, undefined, videos);
  for (let index = 0; index < 5; index++) await start(index);
  await expect(start(5)).rejects.toThrow("TOO_MANY_UPLOADS");
  // Trying one of them again is not a new one.
  expect((await start(4)).resumed).toBe(true);
});

test("one person may start 40 uploads an hour without using them; attached ones do not count", async () => {
  const { intent, create, cancel, bob, staff } = await fixture();
  const name = (index: number) => `capped-media-request-${index}`;
  const attached = await intent(name(0));
  await create(attached, { requestId: name(0) });
  for (let index = 1; index <= 39; index++) await intent(name(index));
  // Cancelled uploads still count: their files may have been sent.
  await cancel(await intent(name(40)));
  await expect(intent(name(41))).rejects.toThrow("TOO_MANY_UPLOADS");
  expect((await intent(name(1))).resumed).toBe(true);
  expect((await intent(name(0))).ticketId).toBeTruthy();
  await intent(name(41), bob);
  await intent(name(41), staff);
  await create(await intent(name(1)), { requestId: name(1) });
  await intent(name(42));
  await expect(intent(name(43))).rejects.toThrow("TOO_MANY_UPLOADS");
  vi.setSystemTime(Date.now() + HOUR + 1);
  await intent(name(43));
});

test("an upload resumes after signing in again, and its Ticket replays", async () => {
  const { t, alice, staff, intent, create } = await fixture();
  for (const [token, requestId] of [[alice, "original-media-request"], [staff, "staff-media-request"]] as const) {
    const handle = await intent(requestId, token);
    const { customerId, staffId } = await whoami(t, token);
    const fresh = await t.mutation(fixtures.session, customerId ? { customerId } : { staffId });
    const resumed = await intent(requestId, fresh);
    expect(resumed).toMatchObject({ intentId: handle.intentId, secret: handle.secret });
    const id = await create(resumed, { token: fresh, requestId });
    expect((await intent(requestId, fresh)).ticketId).toBe(id);
  }
});

test("a lost response reconciles by repeating the same write, without duplicate files", async () => {
  const { t, staff, intent, snapshot, seed } = await fixture();
  const handle = await intent("cli-media-request", staff);
  const input = { token: staff, id: seed.tickets[0], requestId: "cli-attachment-request", expectedVersion: 0,
    media: await sentMedia(handle), uploadIntentId: handle.intentId, uploadIntentSecret: handle.secret };
  let attachments = 0;
  const result = await reconcileUploadWrite(async () => {
    const committed = await t.mutation(api.tickets.attachTicketMedia, input);
    if (++attachments === 1) throw new Error("Lost CLI attachment response");
    return committed;
  });
  expect(attachments).toBe(2);
  expect(result.version).toBe(1);
  const before = await snapshot();
  expect(before.assets).toHaveLength(1);
  expect(before.tickets.find(row => row._id === input.id)?.media).toEqual([{ key: handle.files[0].key, name: "fixture.png", size: 1, type: "image/png" }]);
  expect(before.events.filter(event => event.ticketId === input.id && event.action === "media_attached")).toHaveLength(1);
  expect(before.jobs).toEqual([]);
  await expect(reconcileUploadWrite(async () => {
    await t.mutation(api.tickets.attachTicketMedia, input);
    throw new Error("Unresolved CLI attachment response");
  })).rejects.toThrow("UPLOAD_WRITE_UNKNOWN");
  expect(await snapshot()).toEqual(before);
  const refused = await t.mutation(api.tickets.attachTicketMedia, { ...input, requestId: "second-attachment-request" }).catch(error => error);
  expect(definitiveUploadRejection(refused)).toBe(true);
});

/**
 * The session and Ticket a file address names. Not `readMediaAddress`: the ids
 * of convex-test have capital letters, which real Convex ids never have.
 */
function viewerOf(url: string) {
  const [session, ticket] = url.split("/")[2].split(".");
  return { session, ticket };
}

test("a file's address belongs to one person and one Ticket, and stays the same while they are signed in", async () => {
  const { t, staff, alice, intent, create, seed } = await fixture();
  const handle = await intent();
  const id = await create(handle);
  const address = async (token: string) => (await t.query(api.tickets.getTicket, { token, id }))!.media[0].url;
  const own = await address(alice), theirs = await address(staff);
  expect(own).not.toBe(theirs);
  expect(await address(alice)).toBe(own);
  expect((await t.query(api.tickets.getWorkspaceTicket, { token: alice, projectId: seed.projects[0].id, ticket: id }))!.media[0].url).toBe(own);
  // The CLI reads by number, is not on the app's host and prints the address.
  const { projectKey, ticketNumber } = (await t.run(ctx => ctx.db.get(id as Id<"tickets">)))!;
  expect((await t.query(api.tickets.getTicketByTicketNumber, { token: staff, projectKey, ticketNumber }))!.media[0].url).toMatch(new RegExp(`^${MEDIA_ENV.MEDIA_FILES_URL}/m/`));
  for (const [token, url] of [[alice, own], [staff, theirs]]) {
    const viewer = { session: (await whoami(t, token)).admissionId, ticket: id };
    expect(url).toBe(await mediaAddress(MEDIA_ENV.MEDIA_FILES_SECRET, viewer, handle.files[0].key));
  }
  // Nothing about the address is stored.
  expect((await t.run(ctx => ctx.db.get(id)))!.media[0]).not.toHaveProperty("url");
});

test("an address opens for its Ticket's customer and for staff, and stops with their right to read", async () => {
  const { t, staff, bob, intent, create, seed } = await fixture();
  const projectId = seed.projects[0].id;
  const carol = await t.mutation(fixtures.customer, { username: "carolfixture", projectIds: [projectId] });
  const handle = await intent("original-media-request", carol.session);
  const id = await create(handle, { token: carol.session });
  const viewer = async (token: string) => viewerOf((await t.query(api.tickets.getTicket, { token, id }))!.media[0].url);
  const own = await viewer(carol.session), staffViewer = await viewer(staff);
  const mayRead = (args: { session: string; ticket: string }) => t.query(internal.media_views.mayRead, args);
  expect(await mayRead(own)).toBe(true);
  expect(await mayRead(staffViewer)).toBe(true);
  // Another customer's session does not open it, and Carol's does not open theirs.
  expect(await mayRead({ session: (await whoami(t, bob)).admissionId, ticket: id })).toBe(false);
  expect(await mayRead({ ...own, ticket: seed.tickets[2] })).toBe(false);
  for (const made of ["", "made-up", String(projectId), "x".repeat(64)]) {
    expect(await mayRead({ ...own, session: made })).toBe(false);
    expect(await mayRead({ ...own, ticket: made })).toBe(false);
  }
  expect(await mayRead({ session: id, ticket: own.session })).toBe(false);

  await t.mutation(api.tickets.archiveTicket, { token: carol.session, id, expectedVersion: 0 });
  expect(await mayRead(own)).toBe(false);
  expect(await mayRead(staffViewer)).toBe(true);
  await t.mutation(api.tickets.restoreTicket, { token: staff, id, expectedVersion: 1 });
  expect(await mayRead(own)).toBe(true);

  await t.mutation(api.projects.removeProjectMember, { token: staff, projectId, customerId: carol.customerId });
  expect(await mayRead(own)).toBe(false);
  expect(await mayRead(staffViewer)).toBe(true);
  await t.run(ctx => ctx.db.insert("projectMembers", { projectId, customerId: carol.customerId, createdAt: Date.now() }));
  expect(await mayRead(own)).toBe(true);

  await t.mutation(api.auth.signOut, { refreshToken: carol.refreshToken });
  expect(await mayRead(own)).toBe(false);
  const { staffId } = await whoami(t, staff);
  await t.run(ctx => ctx.db.patch(staffId!, { status: "disabled" }));
  expect(await mayRead(staffViewer)).toBe(false);
});

test("the app Worker alone may ask whether an address still opens", async () => {
  const { t, alice, intent, create, seed } = await fixture();
  const handle = await intent();
  const id = await create(handle);
  const { session, ticket } = viewerOf((await t.query(api.tickets.getTicket, { token: alice, id }))!.media[0].url);
  const ask = async (ticketId: Id<"tickets"> | string, { secret = MEDIA_ENV.MEDIA_FILES_SECRET, at = Date.now() } = {}) => {
    const path = `/v1/media-views/${session}/${ticketId}`;
    const response = await t.fetch(path, { method: "GET", headers: await signRequest(secret, { method: "GET", path }, at) });
    return response.status;
  };
  expect(await ask(ticket)).toBe(200);
  expect(await ask(seed.tickets[2])).toBe(404);
  expect(await ask(`${ticket}/extra`)).toBe(404);
  expect(await ask(ticket, { secret: "another-secret-that-is-long-enough-0000" })).toBe(403);
  expect(await ask(ticket, { at: Date.now() - 5 * 60_000 })).toBe(403);
  expect((await t.fetch(`/v1/media-views/${session}/${ticket}`, { method: "GET" })).status).toBe(403);
  vi.stubEnv("MEDIA_FILES_SECRET", "");
  expect(await ask(ticket)).toBe(403);
});
