import assert from "node:assert/strict";
import test from "node:test";
import type { Id } from "../convex/_generated/dataModel";
import { submitTicketDraft } from "../src/lib/ticket-submit";
import { ConvexError } from "convex/values";
import { MediaRefusedError } from "../shared/send-media";

/** One photo that is already uploaded, for what happens around its intent. */
const photo = new File(["image"], "fixture.png", { type: "image/png" });
const recorded = { key: "recorded-key", name: photo.name, size: photo.size, type: photo.type, receipt: "recorded-receipt" };
const unsent = { key: "unsent-key", name: photo.name, size: photo.size, type: photo.type, grant: "grant" };
const keepIntent = async () => assert.fail("Must not cancel");
const photos = [{ id: "pending", file: photo, previewUrl: "blob:fake", isVideo: false }];

test("a ticket without media keeps idempotency and goes out in one call, without asking to upload", async () => {
  let createdMediaLength = -1;
  const phases: string[] = [];
  const ticketId = "text-only-ticket" as Id<"tickets">;

  const confirmed = await submitTicketDraft(
    {
      mediaEnabled: true,
      cancelUploadIntent: keepIntent,
      createUploadIntent: async () => assert.fail("Nothing to upload"),
      uploadMedia: async () => assert.fail("Nothing to upload"),
      onProgress: () => phases.push("uploading"),
      onSaving: () => phases.push("saving"),
      createTicket: async (args) => {
        phases.push("create");
        createdMediaLength = args.media.length;
        assert.equal("uploadIntentId" in args, false);
        assert.equal(args.requestId, "draft-idempotency-key");
        return ticketId;
      },
    },
    {
      title: "Receipt is blank",
      description: "",
      items: [],
      annotations: [],
      idempotencyKey: "draft-idempotency-key",
    },
  );

  assert.equal(createdMediaLength, 0);
  assert.deepEqual(phases, ["saving", "create"]);
  assert.equal(confirmed, ticketId);
});

test("an attached intent still validates the original create request through its receipt", async () => {
  let checked = false;
  await assert.rejects(submitTicketDraft({
    cancelUploadIntent: keepIntent,
    createUploadIntent: async () => ({ intentId: "attached-intent" as Id<"uploadIntents">, secret: "secret", resumed: true, files: [recorded], ticketId: "existing-ticket" as Id<"tickets"> }),
    createTicket: async args => {
      checked = true;
      assert.equal(args.requestId, "original-request-id");
      assert.equal(args.title, "Changed draft");
      throw new ConvexError({ code: "REQUEST_ID_CONFLICT" });
    },
  }, { title: "Changed draft", description: "", items: photos, annotations: [], idempotencyKey: "original-request-id" }), /REQUEST_ID_CONFLICT/);
  assert.equal(checked, true);
});

// A used upload comes back with its receipts. The browser's own sender runs
// here: anything it tried to send would fail, since Node has no XMLHttpRequest.
test("browser resumes recorded media after re-login without uploading it again", async () => {
  let creates = 0;
  await submitTicketDraft({
    cancelUploadIntent: keepIntent,
    createUploadIntent: async () => ({ intentId: "durable-intent" as Id<"uploadIntents">, secret: "secret", resumed: true, files: [recorded] }),
    createTicket: async args => { creates++; assert.deepEqual(args.media, [{ key: recorded.key, receipt: recorded.receipt }]); },
  }, { title: "Ticket", description: "", items: photos, annotations: [], idempotencyKey: "original-request-id" });
  assert.equal(creates, 1);
});

test("browser reconciles a lost create response with identical input and never cancels an unknown outcome", async () => {
  let cancellations = 0;
  for (const unresolved of [false, true]) {
    const calls: unknown[] = [];
    const submit = submitTicketDraft({
      cancelUploadIntent: async () => { cancellations++; throw new Error("Must not cancel"); },
      createUploadIntent: async () => ({ intentId: "intent" as Id<"uploadIntents">, secret: "secret", resumed: true, files: [recorded] }),
      createTicket: async args => {
        calls.push(args);
        if (unresolved || calls.length === 1) throw new Error("Response lost");
      },
    }, { title: "Ticket", description: "", items: photos, annotations: [], idempotencyKey: "original-request-id" });
    if (unresolved) await assert.rejects(submit, /UPLOAD_WRITE_UNKNOWN/);
    else await submit;
    assert.equal(calls.length, 2);
    assert.deepEqual(calls[0], calls[1]);
  }
  assert.equal(cancellations, 0);
});

test("definitive browser rejection queues guarded cleanup and a request conflict resets the draft key", async () => {
  const cancellations: unknown[] = [];
  let conflicts = 0;
  await assert.rejects(submitTicketDraft({
    cancelUploadIntent: async args => { cancellations.push(args); return { state: "queued" }; },
    createUploadIntent: async () => ({ intentId: "intent" as Id<"uploadIntents">, secret: "secret", resumed: true, files: [recorded] }),
    createTicket: async () => { throw new ConvexError({ code: "REQUEST_ID_CONFLICT" }); },
    onRequestConflict: () => { conflicts++; },
  }, { title: "Ticket", description: "", items: photos, annotations: [], idempotencyKey: "original-request-id" }), /REQUEST_ID_CONFLICT/);
  assert.equal(conflicts, 1);
  assert.deepEqual(cancellations, [{ intentId: "intent", secret: "secret" }]);
});

for (const cancelArrives of [true, false]) test(`a refused first upload renews the draft key and a lost one keeps it, ${cancelArrives ? "canceling only what was refused" : "even when the cancel is lost"}`, async () => {
  const cancellations: unknown[] = [];
  let renewals = 0, lost = 0;
  let error: Error = new Error("Upload connection lost");
  const submit = (type: "image/png" | "video/mp4") => submitTicketDraft({
    cancelUploadIntent: async args => {
      cancellations.push(args);
      if (!cancelArrives) throw new Error("Cancel response lost");
      return { state: "queued" };
    },
    onRequestConflict: () => { renewals++; },
    onUploadLost: () => { lost++; },
    onCleanupError: () => assert.fail("The upload failure already says what to do"),
    createUploadIntent: async () => ({ intentId: "intent" as Id<"uploadIntents">, secret: "secret", resumed: false, files: [{ key: "unsent-key", name: "fixture", size: 4, type, grant: "grant" }] }),
    uploadMedia: async () => { throw error; },
    createTicket: async () => { assert.fail("Upload failed"); },
  }, { title: "Ticket", description: "", items: [{ id: "pending", file: new File(["file"], "fixture", { type }), previewUrl: "blob:fake", isVideo: type === "video/mp4" }], annotations: [], idempotencyKey: "original-request-id" });
  await assert.rejects(submit("image/png"), { message: "PHOTO_UPLOAD_FAILED", cause: error });
  await assert.rejects(submit("video/mp4"), { message: "MEDIA_UPLOAD_FAILED", cause: error });
  // What arrived stays, for the next try.
  assert.deepEqual([cancellations.length, renewals, lost], [0, 0, 2]);
  // The Worker's refusals: what the person can act on stays, the rest names what did not go.
  error = new MediaRefusedError(403, true);
  await assert.rejects(submit("image/png"), { message: "PHOTO_UPLOAD_FAILED", cause: error });
  error = new MediaRefusedError(422, false);
  await assert.rejects(submit("video/mp4"), { message: "MEDIA_UPLOAD_FAILED", cause: error });
  error = new MediaRefusedError(422, true);
  await assert.rejects(submit("image/png"), value => value === error && error.message === "IMAGE_INVALID");
  // 403 means that the right to send ended, and a new try gets a new one.
  assert.deepEqual(cancellations, Array(2).fill({ intentId: "intent", secret: "secret" }));
  assert.deepEqual([renewals, lost], [2, 3]);
});

test("a cancel whose cleanup failed is reported after a rejection, without hiding the rejection", async () => {
  const reported: unknown[] = [];
  await assert.rejects(submitTicketDraft({
    cancelUploadIntent: async () => ({ state: "failed" }),
    onCleanupError: error => reported.push(error),
    createUploadIntent: async () => ({ intentId: "intent" as Id<"uploadIntents">, secret: "secret", resumed: true, files: [recorded] }),
    createTicket: async () => { throw new ConvexError({ code: "TICKET_UNAVAILABLE" }); },
  }, { title: "Ticket", description: "", items: photos, annotations: [], idempotencyKey: "original-request-id" }), /TICKET_UNAVAILABLE/);
  assert.deepEqual(reported.map(error => (error as Error).message), ["UPLOAD_CLEANUP_FAILED"]);
});

test("an upload error while an earlier create may have been written never cancels or renews the key", async () => {
  const error = new Error("Upload connection lost");
  await assert.rejects(submitTicketDraft({
    reconciling: true,
    cancelUploadIntent: keepIntent,
    onRequestConflict: () => assert.fail("The earlier create may exist under this key"),
    createUploadIntent: async () => ({ intentId: "intent" as Id<"uploadIntents">, secret: "secret", resumed: true, files: [unsent] }),
    uploadMedia: async () => { throw error; },
    createTicket: async () => { assert.fail("Upload failed"); },
  }, { title: "Ticket", description: "", items: photos, annotations: [], idempotencyKey: "original-request-id" }), value => value === error);
});

test("a rejected reconciliation after response loss still never authorizes browser cleanup", async () => {
  let cancellations = 0;
  let attempts = 0;
  await assert.rejects(submitTicketDraft({
    cancelUploadIntent: async () => { cancellations++; throw new Error("Must not cancel"); },
    createUploadIntent: async () => ({ intentId: "intent" as Id<"uploadIntents">, secret: "secret", resumed: true, files: [recorded] }),
    createTicket: async () => { throw new Error(++attempts === 1 ? "Response lost" : "SESSION_EXPIRED"); },
  }, { title: "Ticket", description: "", items: photos, annotations: [], idempotencyKey: "original-request-id" }), /UPLOAD_WRITE_UNKNOWN/);
  assert.equal(attempts, 2);
  assert.equal(cancellations, 0);
});


test("aborting an upload cancels its guarded intent and renews the draft key", async () => {
  const controller = new AbortController();
  const cancellations: unknown[] = [];
  let renewals = 0;
  await assert.rejects(submitTicketDraft({
    signal: controller.signal,
    cancelUploadIntent: async args => { cancellations.push(args); return { state: "completed" }; },
    createUploadIntent: async () => ({ intentId: "intent" as Id<"uploadIntents">, secret: "secret", resumed: false, files: [unsent] }),
    uploadMedia: async () => { controller.abort(); throw new DOMException("Aborted", "AbortError"); },
    createTicket: async () => { assert.fail("Cancelled upload must not create a Ticket"); },
    onRequestConflict: () => { renewals++; },
  }, { title: "Ticket", description: "", items: photos, annotations: [], idempotencyKey: "original-request-id" }), { name: "AbortError" });
  assert.deepEqual(cancellations, [{ intentId: "intent", secret: "secret" }]);
  assert.equal(renewals, 1);
});

test("cancelling without a connection does not wait for it", async context => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const attempt = (step: "asking" | "sending") => {
    const controller = new AbortController();
    let sending!: () => void;
    const there = new Promise<void>(resolve => { sending = resolve; });
    const never = () => new Promise<never>(() => {});
    const done = submitTicketDraft({
      signal: controller.signal,
      // Convex keeps both until the phone is back online.
      createUploadIntent: async () => { if (step === "asking") { sending(); return await never(); } return { intentId: "intent" as Id<"uploadIntents">, secret: "secret", resumed: false, files: [unsent] }; },
      cancelUploadIntent: never,
      uploadMedia: async (_files, options) => { sending(); return await new Promise((_resolve, reject) => options.signal!.addEventListener("abort", () => reject(options.signal!.reason))); },
      createTicket: async () => assert.fail("Cancelled before create"),
    }, { title: "Ticket", description: "", items: photos, annotations: [], idempotencyKey: "original-request-id" });
    return there.then(() => { controller.abort(); setImmediate(() => context.mock.timers.tick(3_000)); return done; });
  };
  await assert.rejects(attempt("asking"), { name: "AbortError" });
  await assert.rejects(attempt("sending"), { name: "AbortError" });
});

test("abort during an unknown create never cancels the intent or renews the receipt key", async () => {
  let cancelled = 0;
  let renewed = 0;
  const controller = new AbortController();
  await assert.rejects(submitTicketDraft({
    signal: controller.signal, onRequestConflict: () => { renewed++; },
    cancelUploadIntent: async () => { cancelled++; throw new Error("Must not cancel"); },
    createUploadIntent: async () => ({ intentId: "intent" as Id<"uploadIntents">, secret: "secret", resumed: true, files: [recorded] }),
    createTicket: async () => { controller.abort(); throw new Error("response lost"); },
  }, { title: "Ticket", description: "", items: photos, annotations: [], idempotencyKey: "keep-key" }), /UPLOAD_WRITE_UNKNOWN/);
  assert.equal(cancelled, 0);
  assert.equal(renewed, 0);
});

test("an abort before create renews the draft key even when its cancellation is unknown", async () => {
  const controller = new AbortController();
  let renewed = 0;
  let reported = 0;
  await assert.rejects(submitTicketDraft({
    signal: controller.signal,
    cancelUploadIntent: async () => { throw new Error("Cancel response lost"); }, onRequestConflict: () => { renewed++; }, onCleanupError: () => { reported++; },
    createUploadIntent: async () => { controller.abort(); return { intentId: "intent" as Id<"uploadIntents">, secret: "secret", resumed: true, files: [recorded] }; },
    createTicket: async () => { assert.fail("Cancelled before create"); },
  }, { title: "Ticket", description: "", items: photos, annotations: [], idempotencyKey: "keep-key" }), { name: "AbortError" });
  // No create was sent under the old key, so no Ticket can exist for it.
  assert.equal(renewed, 1);
  assert.equal(reported, 1);
});

test("aborting a reconciliation before create preserves the earlier uncertain receipt", async () => {
  const controller = new AbortController();
  let cancellations = 0;
  let renewals = 0;
  await assert.rejects(submitTicketDraft({
    cancelUploadIntent: async () => { cancellations++; throw new Error("Must keep the original intent"); },
    reconciling: true,
    signal: controller.signal,
    onRequestConflict: () => { renewals++; },
    createUploadIntent: async () => {
      controller.abort();
      return { intentId: "intent" as Id<"uploadIntents">, secret: "secret", resumed: true, files: [recorded] };
    },
    createTicket: async () => { assert.fail("Cancelled before create"); },
  }, { title: "Ticket", description: "", items: photos, annotations: [], idempotencyKey: "original-request-id" }), { name: "AbortError" });
  assert.equal(cancellations, 0);
  assert.equal(renewals, 0);
});

test("an authorization failure during receipt reconciliation preserves the request key", async () => {
  let renewals = 0;
  await assert.rejects(submitTicketDraft({
    cancelUploadIntent: keepIntent,
    reconciling: true,
    onRequestConflict: () => { renewals++; },
    createUploadIntent: async () => { throw new ConvexError({ code: "SESSION_EXPIRED" }); },
    createTicket: async () => { assert.fail("Authorization failed before create"); },
  }, { title: "Ticket", description: "", items: photos, annotations: [], idempotencyKey: "original-request-id" }), /SESSION_EXPIRED/);
  assert.equal(renewals, 0);
});

test("a definitive reply rejection after response loss unlocks the same draft", async () => {
  const draft = { title: "", description: "Test reply", items: [], annotations: [], idempotencyKey: "test-reply-key" };
  let renewals = 0;
  let calls = 0;
  let code = "TICKET_UNAVAILABLE";
  const deps = {
    mediaEnabled: false,
    cancelUploadIntent: keepIntent,
    noReceiptErrors: new Set(["PAGE_UNAVAILABLE"]),
    onRequestConflict: () => { renewals++; },
    createUploadIntent: async () => assert.fail("Text reply cannot create an upload"),
    createTicket: async () => {
      if (++calls <= 2) throw new Error("Response lost");
      throw new ConvexError({ code });
    },
  };
  await assert.rejects(submitTicketDraft(deps, draft), /UPLOAD_WRITE_UNKNOWN/);
  assert.equal(renewals, 0);
  await assert.rejects(submitTicketDraft({ ...deps, reconciling: true }, draft), /TICKET_UNAVAILABLE/);
  assert.equal(renewals, 0, "A Ticket that vanished before the receipt lookup leaves the prior outcome unknown");
  code = "PAGE_UNAVAILABLE";
  await assert.rejects(submitTicketDraft({ ...deps, reconciling: true }, draft), /PAGE_UNAVAILABLE/);
  assert.equal(renewals, 1);
});
