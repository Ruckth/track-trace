import assert from "node:assert/strict";
import test from "node:test";
import { ConvexError } from "convex/values";
import type { Id } from "../convex/_generated/dataModel";
import { DisposableTicketDraft, STALL_MS } from "../src/features/tickets/draft";

function fixture() {
  const revoked: string[] = [];
  let sequence = 0;
  const draft = new DisposableTicketDraft("original-project" as Id<"projects">, {
    createURL: file => `blob:${file.name}`, revokeURL: url => revoked.push(url), requestKey: () => `key-${sequence++}`, now: () => 42,
  });
  const file = new File(["fake image"], "fixture.png", { type: "image/png" });
  draft.setTitle("Ticket");
  draft.addFiles([file]);
  // A used upload: it has its receipt, so nothing is sent.
  const media = { key: "fake-key", receipt: "fake-receipt", name: file.name, size: file.size, type: file.type };
  const deps = {
    createUploadIntent: async () => ({ intentId: "intent" as Id<"uploadIntents">, secret: "secret", resumed: true, files: [media] }),
    cancelUploadIntent: async (): Promise<{ state: "queued" }> => ({ state: "queued" }),
    createTicket: async () => {},
  };
  return { draft, revoked, file, deps };
}

test("removing media drops its pending annotations and revokes only its own preview once", async () => {
  const { draft, revoked } = fixture();
  const item = draft.getSnapshot().items[0];
  await draft.addAnnotation({ mediaIndex: 0, kind: "point", x: 0.25, y: 0.75, text: " Note " });
  assert.equal(draft.getSnapshot().annotations[0].createdAt, 42);
  draft.remove(item);
  draft.remove(item);
  assert.deepEqual(draft.getSnapshot().annotations, []);
  draft.dispose();
  draft.dispose();
  assert.deepEqual(revoked, [item.previewUrl]);
});

for (const ending of ["dispose", "success"] as const) test(`${ending} releases preview and abort exactly once, including later unmount`, async () => {
  const { draft, revoked, deps } = fixture();
  let release!: () => void;
  let started!: () => void;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const held = new Promise<void>(resolve => { release = resolve; });
  const originalAbort = AbortController.prototype.abort;
  let aborts = 0;
  AbortController.prototype.abort = function () { aborts++; originalAbort.call(this); };
  try {
    const submission = draft.submit({ ...deps, createTicket: async () => { started(); await held; } });
    await ready;
    if (ending !== "success") draft[ending]();
    release();
    assert.equal(await submission, ending === "success");
    draft.dispose();
    assert.equal(aborts, 1);
    assert.deepEqual(revoked, ["blob:fixture.png"]);
  } finally { AbortController.prototype.abort = originalAbort; }
});

test("Cancel after create starts keeps all draft content and the request key for an unknown outcome", async () => {
  const { draft, revoked, deps } = fixture();
  draft.setDescription("Keep this description");
  await draft.addAnnotation({ mediaIndex: 0, kind: "point", x: 0.25, y: 0.75, text: "Keep this pin" });
  const before = draft.getSnapshot();
  let started!: () => void;
  let release!: () => void;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const held = new Promise<void>(resolve => { release = resolve; });
  const submission = draft.submit({ ...deps, createTicket: async () => { started(); await held; throw new Error("Response lost"); } });
  await ready;
  draft.cancel();
  assert.equal(draft.getSnapshot().title, before.title);
  assert.equal(draft.getSnapshot().description, before.description);
  assert.deepEqual(draft.getSnapshot().items, before.items);
  assert.deepEqual(draft.getSnapshot().annotations, before.annotations);
  assert.equal(draft.getSnapshot().idempotencyKey, before.idempotencyKey);
  assert.deepEqual(revoked, []);
  release();
  assert.equal(await submission, false);
  assert.equal(draft.getSnapshot().progress, null);
  assert.equal(draft.getSnapshot().idempotencyKey, before.idempotencyKey);
  draft.dispose();
  assert.deepEqual(revoked, ["blob:fixture.png"]);
});

test("busy drafts reject input and a late Cancel preserves the confirmed Ticket", async () => {
  const { draft, deps, revoked, file } = fixture();
  const before = draft.getSnapshot();
  let started!: () => void;
  let release!: () => void;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const held = new Promise<void>(resolve => { release = resolve; });
  const id = "created-ticket" as Id<"tickets">;
  const pending = draft.submit({ ...deps, createTicket: async () => { started(); await held; return id; } });
  await ready;
  draft.setTitle("Dropped title");
  draft.setDescription("Dropped description");
  draft.addFiles([file]);
  draft.remove(before.items[0]);
  assert.equal(await draft.addAnnotation({ mediaIndex: 0, kind: "point", x: 0.2, y: 0.4, text: "Dropped pin" }), false);
  assert.equal(draft.getSnapshot().stage, "saving");
  draft.cancel();
  assert.equal(draft.getSnapshot().stage, "saving");
  release();
  assert.equal(await pending, true);
  assert.equal(draft.lastSubmittedId, id);
  assert.equal(draft.getSnapshot().stage, "confirmed");
  assert.equal(draft.getSnapshot().progress, null);
  assert.equal(draft.getSnapshot().items.length, 0);
  assert.equal(await draft.submit(deps), false);
  assert.deepEqual(revoked, ["blob:fixture.png"]);
  draft.dispose();
});

test("Project identity and request key survive unknown outcome; retry returns the original creation", async () => {
  const { draft, deps } = fixture();
  const key = draft.getSnapshot().idempotencyKey;
  const calls: unknown[] = [];
  let unknown = true;
  const createTicket = async (input: Parameters<Parameters<typeof draft.submit>[0]["createTicket"]>[0]) => {
    calls.push(input);
    assert.equal(input.projectId, "original-project");
    if (unknown) throw new Error("response lost after commit");
  };
  assert.equal(await draft.submit({ ...deps, createTicket }), false);
  assert.equal(draft.getSnapshot().idempotencyKey, key);
  assert.equal(draft.getSnapshot().items.length, 1);
  unknown = false;
  assert.equal(await draft.submit({ ...deps, createTicket }), true);
  assert.deepEqual(calls[0], calls[1]);
  assert.deepEqual(calls[0], calls[2]);
});

test("a definitive request conflict renews the draft key for the next explicit submit", async () => {
  const { draft, deps } = fixture();
  const key = draft.getSnapshot().idempotencyKey;
  assert.equal(await draft.submit({ ...deps, createUploadIntent: async () => { throw new ConvexError({ code: "UPLOAD_REQUEST_CONFLICT" }); } }), false);
  assert.notEqual(draft.getSnapshot().idempotencyKey, key);
  draft.dispose();
});

test("cancelAndSettle waits for guarded cleanup before releasing the session", async () => {
  const { draft, deps } = fixture();
  let release!: () => void;
  let cancelStarted!: () => void;
  const cleanupStarted = new Promise<void>(resolve => { cancelStarted = resolve; });
  const held = new Promise<void>(resolve => { release = resolve; });
  const cancelUploadIntent = async () => {
    cancelStarted();
    await held;
    return { state: "queued" as const };
  };
  try {
    const submit = draft.submit({ ...deps, cancelUploadIntent });
    assert.equal(draft.getSnapshot().stage, "upload");
    let settled = false;
    const cancellation = draft.cancelAndSettle().then(() => { settled = true; });
    await cleanupStarted;
    assert.equal(settled, false);
    assert.equal(draft.getSnapshot().stage, "canceling");
    draft.cancel();
    assert.equal(draft.getSnapshot().stage, "canceling");
    release();
    await cancellation;
    assert.equal(await submit, false);
    assert.equal(draft.getSnapshot().progress, null);
    assert.equal(draft.getSnapshot().canceled, true);
    assert.equal(draft.getSnapshot().error, null);
  } finally {
    release();
    draft.dispose();
  }
});

test("a reconciled successful create exposes its Ticket for selection after the composer closes", async () => {
  const { draft, deps } = fixture();
  const id = "created-ticket" as Id<"tickets">;
  let calls = 0;
  assert.equal(await draft.submit({ ...deps, createTicket: async () => {
    if (++calls === 1) throw new Error("response lost after create");
    return id;
  } }), true);
  assert.equal(calls, 2);
  assert.equal(draft.lastSubmittedId, id);
  assert.equal(draft.getSnapshot().title, "");
  draft.dispose();
});

test("text-only composer refuses a retained file and submits plain text without upload transport", async () => {
  const { draft, deps } = fixture();
  const classification = { product: "printer", symptom: "blank", restricted: true };
  draft.setRoutingClassification(classification);
  let intentCalls = 0;
  let submitCalls = 0;
  const textOnly = {
    ...deps,
    mediaEnabled: false,
    createUploadIntent: async () => { intentCalls++; throw new Error("unexpected upload intent"); },
    createTicket: async (args: Parameters<Parameters<typeof draft.submit>[0]["createTicket"]>[0]) => {
      submitCalls++;
      assert.deepEqual(args, {
        requestId: "key-0", title: "Ticket", description: "",
        media: [], annotations: [], routingClassification: classification, projectId: "original-project",
      });
      return "new-text-id" as Id<"tickets">;
    },
  };
  assert.equal(await draft.submit(textOnly), false);
  assert.match(String(draft.getSnapshot().error), /PILOT_MEDIA_DISABLED/);
  assert.equal(submitCalls, 0);
  draft.remove(draft.getSnapshot().items[0]);
  assert.equal(await draft.submit(textOnly), true);
  assert.equal(draft.lastSubmittedId, "new-text-id");
  assert.equal(submitCalls, 1);
  assert.equal(intentCalls, 0);
});

/** A draft holding one image and one video, with an injected image preparation. */
function preparedFixture(prepareImage: (file: File) => Promise<File>) {
  let sequence = 0;
  const draft = new DisposableTicketDraft("original-project" as Id<"projects">, {
    prepareImage, createURL: file => `blob:${file.name}`, revokeURL: () => {}, requestKey: () => `key-${sequence++}`, now: () => 42,
  });
  const image = new File(["original image bytes"], "photo.jpg", { type: "image/jpeg" });
  const video = new File(["fake video"], "clip.mp4", { type: "video/mp4" });
  draft.setTitle("Ticket");
  draft.addFiles([image, video]);
  const declared: Array<Array<{ name: string; size: number; type: string }>> = [];
  const deps = {
    createUploadIntent: async (args: { files: Array<{ name: string; size: number; type: string }> }) => {
      declared.push(args.files);
      return { intentId: "intent" as Id<"uploadIntents">, secret: "secret", resumed: true, files: args.files.map((file, index) => ({ ...file, key: `key-${index}`, receipt: `receipt-${index}` })) };
    },
    cancelUploadIntent: async (): Promise<{ state: "queued" }> => ({ state: "queued" }),
    createTicket: async () => {},
  };
  return { draft, image, video, declared, deps };
}

test("submission uploads prepared images, never videos, and keeps the originals for previews and retries", async () => {
  const prepared = new File(["webp"], "photo.webp", { type: "image/webp" });
  const calls: File[] = [];
  const { draft, image, video, declared, deps } = preparedFixture(async file => { calls.push(file); return prepared; });
  assert.equal(await draft.submit(deps), true);
  assert.deepEqual(calls, [image]);
  assert.deepEqual(declared, [[{ name: "photo.webp", size: 4, type: "image/webp" }, { name: video.name, size: video.size, type: video.type }]]);
});

test("a photo starts preparing when it is added, a video never does", () => {
  const warmed: File[] = [];
  const draft = new DisposableTicketDraft("original-project" as Id<"projects">, {
    warmImage: file => { warmed.push(file); }, createURL: file => `blob:${file.name}`, revokeURL: () => {}, requestKey: () => crypto.randomUUID(), now: () => 42,
  });
  const photo = new File(["photo"], "photo.jpg", { type: "image/jpeg" });
  draft.addFiles([photo, new File(["video"], "clip.mp4", { type: "video/mp4" })]);
  assert.deepEqual(warmed, [photo]);
  assert.equal(draft.getSnapshot().items[0].file, photo);
  draft.dispose();
});

test("a photo this browser cannot open leaves the draft at once and says why; one that may still work stays", async () => {
  const revoked: string[] = [];
  const draft = new DisposableTicketDraft("original-project" as Id<"projects">, {
    warmImage: async file => { throw new Error(file.name === "phone.heic" ? "IMAGE_FORMAT_UNSUPPORTED" : "IMAGE_INVALID"); },
    createURL: file => `blob:${file.name}`, revokeURL: url => revoked.push(url), requestKey: () => crypto.randomUUID(), now: () => 42,
  });
  draft.addFiles(["phone.heic", "busy.jpg"].map(name => new File([name], name, { type: "image/heic" })));
  await new Promise(resolve => setTimeout(resolve));
  assert.deepEqual(draft.getSnapshot().items.map(item => item.file.name), ["busy.jpg"]);
  assert.equal((draft.getSnapshot().error as Error).message, "IMAGE_FORMAT_UNSUPPORTED");
  assert.deepEqual(revoked, ["blob:phone.heic"]);
  draft.dispose();
});

test("what is sent goes on in a draft of its own, comes back before new words, and an edited picture is not made smaller again", async () => {
  const revoked: string[] = [], prepared: string[] = [];
  let key = 0;
  const draft = new DisposableTicketDraft("original-project" as Id<"projects">, {
    prepareImage: async file => { prepared.push(file.name); return file; },
    createURL: file => `blob:${file.name}`, revokeURL: url => revoked.push(url), requestKey: () => `key-${key++}`, now: () => 42,
  });
  draft.addFiles([new File(["a"], "a.png", { type: "image/png" }), new File(["b"], "b.png", { type: "image/png" })]);
  assert.equal(draft.applyImageEdit(draft.getSnapshot().items[0], new File(["edited"], "x.png", { type: "image/png" }), { x: 0, y: 0, width: 1, height: 1 }), true);
  draft.setDescription("First");
  const edited = draft.getSnapshot().items[0].previewUrl;
  assert.deepEqual(revoked.splice(0), ["blob:a.png"]);
  const part = draft.split()!;
  assert.deepEqual([draft.hasContent(), part.getSnapshot().description, part.getSnapshot().items.length], [false, "First", 2]);
  draft.addFiles([new File(["c"], "c.png", { type: "image/png" })]);
  assert.equal(draft.merge(part), true);
  assert.deepEqual(draft.getSnapshot().items.map(item => item.previewUrl), [edited, "blob:b.png", "blob:c.png"]);
  assert.equal(draft.merge(part), false, "only once");
  const { deps } = fixture();
  assert.equal(await draft.submit({ ...deps, createUploadIntent: async ({ files }) => ({ intentId: "intent" as Id<"uploadIntents">, secret: "secret", resumed: true, files: files.map((file, index) => ({ ...file, key: `file-${index}`, receipt: "receipt" })) }) }), true);
  assert.deepEqual(prepared, ["b.png", "c.png"]);
  assert.deepEqual(revoked, [edited, "blob:b.png", "blob:c.png"], "each preview is freed once");
  draft.dispose();
});

test("renamed attachments keep the chosen stem through image preparation and retain the original preview", async () => {
  const prepared = new File(["webp"], "photo.webp", { type: "image/webp" });
  const { draft, image, video, declared, deps } = preparedFixture(async () => prepared);
  const [photo, clip] = draft.getSnapshot().items;
  draft.renameAttachment(photo.id, "Receipt.v2.jpg");
  draft.renameAttachment(clip.id, "Terminal freeze");
  assert.equal(draft.getSnapshot().items[0].file, image);
  assert.equal(draft.getSnapshot().items[0].previewUrl, photo.previewUrl);
  assert.equal(draft.getSnapshot().items[0].name, "Receipt.v2.jpg");
  assert.equal(await draft.submit(deps), true);
  assert.deepEqual(declared, [[{ name: "Receipt.v2.webp", size: 4, type: "image/webp" }, { name: "Terminal freeze.mp4", size: video.size, type: video.type }]]);
});

test("a failed or oversized preparation leaves the draft intact with its error, and a retry prepares again", async () => {
  let outcome: "invalid" | "large" | "ok" = "invalid";
  const { draft, image, declared, deps } = preparedFixture(async () => {
    if (outcome === "invalid") throw new Error("IMAGE_ANIMATION_UNSUPPORTED");
    if (outcome === "large") return new File([new Uint8Array(8 * 1024 * 1024 + 1)], "photo.png", { type: "image/png" });
    return new File(["ok"], "photo.webp", { type: "image/webp" });
  });
  const before = draft.getSnapshot();
  assert.equal(await draft.submit(deps), false);
  assert.equal((draft.getSnapshot().error as Error).message, "IMAGE_ANIMATION_UNSUPPORTED");
  outcome = "large";
  assert.equal(await draft.submit(deps), false);
  assert.equal((draft.getSnapshot().error as Error).message, "IMAGE_TOO_LARGE");
  const after = draft.getSnapshot();
  assert.deepEqual([after.items, after.idempotencyKey, after.progress], [before.items, before.idempotencyKey, null]);
  assert.equal(after.items[0].file, image, "the original stays selected");
  assert.equal(declared.length, 0, "nothing is declared or uploaded before every image is prepared");
  outcome = "ok";
  assert.equal(await draft.submit(deps), true);
  assert.equal(declared[0][0].name, "photo.webp");
});

test("an applied crop updates only its image and reprojects that image's pin after reorder", async () => {
  const { draft, revoked } = fixture();
  const original = draft.getSnapshot().items[0];
  draft.addFiles([new File(["other"], "other.png", { type: "image/png" })]);
  const other = draft.getSnapshot().items[1];
  await draft.addAnnotation({ mediaIndex: 0, kind: "point", x: 0.25, y: 0.75, text: "Expected change" });
  await draft.addAnnotation({ mediaIndex: 1, kind: "point", x: 0.25, y: 0.75, text: "Other image" });
  draft.setDescription("See [2]");
  draft.reorder([other, original]);

  const before = draft.getSnapshot();
  const edited = new File(["reviewed bytes"], "customer-name.png", { type: "image/png" });
  assert.equal(draft.applyImageEdit(original, edited, { x: 0.3, y: 0, width: 0.5, height: 1 }), false);
  assert.equal(draft.applyImageEdit(original, edited, { x: NaN, y: 0, width: 0.5, height: 1 }), false);
  assert.equal(draft.getSnapshot(), before);
  assert.deepEqual(revoked, []);

  const crop = { x: 0, y: 0.5, width: 0.5, height: 0.5 };
  assert.equal(draft.applyImageEdit(original, edited, crop), true);
  const applied = draft.getSnapshot();
  const replacement = applied.items[1];
  assert.equal(applied.items[0], other);
  assert.equal(replacement.id, original.id);
  assert.match(replacement.file.name, /^image-key-\d+\.png$/);
  assert.equal(await replacement.file.text(), "reviewed bytes");
  assert.deepEqual(applied.annotations, [{ ...before.annotations[0], x: 0.5, y: 0.5 }, before.annotations[1]]);
  assert.equal(applied.description, "See [2]");
  assert.deepEqual(revoked, [original.previewUrl]);
  assert.equal(draft.applyImageEdit(original, edited, crop), false);
  draft.remove(replacement);
  assert.equal(draft.applyImageEdit(replacement, edited, crop), false);
  assert.deepEqual(revoked, [original.previewUrl, replacement.previewUrl]);
  draft.dispose();
});

test("a failed first upload leaves the draft open: the photo can go and the rest is sent under a new key", async () => {
  const { draft, revoked, deps } = fixture();
  draft.setDescription("Keep this");
  const key = draft.getSnapshot().idempotencyKey;
  const requests: string[] = [];
  const online: Parameters<typeof draft.submit>[0] = {
    ...deps,
    cancelUploadIntent: async () => { throw new Error("Offline"); },
    createUploadIntent: async ({ idempotencyKey, files }) => ({ intentId: `intent-${idempotencyKey}` as Id<"uploadIntents">, secret: "secret", resumed: false, files: files.map((file, index) => ({ ...file, key: `key-${index}`, grant: "grant" })) }),
    uploadMedia: async () => { throw new Error("Upload connection lost"); },
    createTicket: async args => { requests.push(args.requestId); return "sent" as Id<"tickets">; },
  };
  try {
    assert.equal(await draft.submit(online), false);
    const failed = draft.getSnapshot();
    assert.equal(failed.retryLocked, false);
    assert.equal((failed.error as Error).message, "PHOTO_UPLOAD_FAILED");
    // The upload can go on, as long as the files stay the same.
    assert.equal(failed.idempotencyKey, key);
    assert.deepEqual([failed.title, failed.description, failed.items.length], ["Ticket", "Keep this", 1]);
    draft.remove(failed.items[0]);
    assert.deepEqual(revoked, ["blob:fixture.png"]);
    assert.equal(await draft.submit(online), true);
    assert.equal(requests.length, 1);
    assert.notEqual(requests[0], key);
  } finally {
    draft.dispose();
  }
});

test("sending again after a lost connection goes on with the same files, whatever happened to the words", async () => {
  const { draft, deps } = fixture();
  const key = draft.getSnapshot().idempotencyKey, asked: string[] = [], sent: File[] = [], created: { requestId: string; description: string }[] = [];
  let online = false;
  const send: Parameters<typeof draft.submit>[0] = {
    ...deps,
    cancelUploadIntent: async () => assert.fail("What arrived is still needed"),
    createUploadIntent: async ({ idempotencyKey, files }) => { asked.push(idempotencyKey); return { intentId: "intent" as Id<"uploadIntents">, secret: "secret", resumed: asked.length > 1, files: files.map((file, index) => ({ ...file, key: `key-${index}`, grant: "grant" })) }; },
    uploadMedia: async files => {
      sent.push(...files.map(({ file }) => file as File));
      if (!online) throw new Error("Upload connection lost");
      return files.map(({ target }) => ({ key: target.key, receipt: "receipt" }));
    },
    createTicket: async ({ requestId, description }) => { created.push({ requestId, description }); return "sent" as Id<"tickets">; },
  };
  try {
    assert.equal(await draft.submit(send), false);
    draft.setDescription("More words");
    assert.equal(await draft.submit(send), false);
    online = true;
    assert.equal(await draft.submit(send), true);
    assert.deepEqual(asked, [key, key, key]);
    assert.ok(sent.length === 3 && sent.every(file => file === sent[0]));
    assert.deepEqual(created, [{ requestId: key, description: "More words" }]);
  } finally { draft.dispose(); }
});

test("a send without news says so after a while, keeps its key and ends clean", async context => {
  context.mock.timers.enable({ apis: ["setTimeout"] });
  const { draft, deps } = fixture();
  const key = draft.getSnapshot().idempotencyKey;
  let started!: () => void;
  let answer!: (id: Id<"tickets">) => void;
  const ready = new Promise<void>(resolve => { started = resolve; });
  const requests: string[] = [];
  const submission = draft.submit({ ...deps, createTicket: args => {
    requests.push(args.requestId);
    started();
    return new Promise(resolve => { answer = resolve; });
  } });
  await ready;
  context.mock.timers.tick(STALL_MS - 1);
  assert.equal(draft.isStalled(), false);
  context.mock.timers.tick(1);
  assert.equal(draft.isStalled(), true);
  assert.equal(draft.isSubmitting(), true);
  // Leaving does not wait for a connection that is gone.
  await draft.cancelAndSettle();
  assert.equal(await draft.submit(deps), false, "a second send cannot start");
  answer("sent-late" as Id<"tickets">);
  assert.equal(await submission, true);
  assert.deepEqual(requests, [key]);
  assert.equal(draft.isStalled(), false);
  assert.equal(draft.lastSubmittedId, "sent-late");
  context.mock.timers.tick(STALL_MS);
  assert.equal(draft.isStalled(), false);
  draft.dispose();
});

test("an uncertain create retries frozen files, annotations and cover order, and asks before sending again", async () => {
  let preparations = 0;
  const draft = new DisposableTicketDraft("original-project" as Id<"projects">, {
    prepareImage: async file => { preparations++; return file; },
    createURL: file => `blob:${file.name}`, revokeURL: () => {},
    requestKey: (() => { let next = 0; return () => `key-${next++}`; })(),
    now: () => 42,
  });
  const image = (text: string) => new File([text], "same.png", { type: "image/png" });
  draft.addFiles([image("old"), image("A"), new File(["B"], "other.png", { type: "image/png" })]);
  for (const item of draft.getSnapshot().items.slice(1)) draft.renameAttachment(item.id, "Payment");
  const original = draft.getSnapshot().items[0];
  const crop = { x: 0, y: 0, width: 1, height: 1 };
  assert.equal(draft.applyImageEdit(original, image("reviewed"), crop), true);
  await draft.addAnnotation({ mediaIndex: 0, kind: "point", x: 0.25, y: 0.75, text: "Original pin" });
  draft.setTitle("Original title");
  draft.setDescription("Original description [1]");
  const before = draft.getSnapshot();
  const stored = new Map<string, string>();
  const declarations: unknown[] = [];
  const sends: Array<{ resumed: boolean; keys: string[] }> = [];
  let creates = 0;
  const deps: Parameters<typeof draft.submit>[0] = {
    cancelUploadIntent: async () => assert.fail("An unknown outcome keeps its intent"),
    createUploadIntent: async args => {
      declarations.push(args);
      return {
        intentId: "intent" as Id<"uploadIntents">, secret: "secret", resumed: declarations.length > 1,
        files: args.files.map((file, index) => ({ ...file, key: `stored-${index}`, grant: "grant" })),
      };
    },
    uploadMedia: async (files, { resumed }) => {
      assert.deepEqual(await Promise.all(files.map(({ file }) => file.text())), ["reviewed", "A", "B"]);
      assert.equal(files[0].file, before.items[0].file);
      assert.deepEqual(files.slice(1).map(({ file }) => (file as File).name), ["Payment-2-1.png", "Payment-3-1.png"]);
      assert.deepEqual(files.map(({ target }) => target.name), files.map(({ file }) => (file as File).name));
      sends.push({ resumed, keys: files.map(({ target }) => target.key) });
      for (const { file, target } of files) stored.set(target.key, await file.text());
      return files.map(({ target }) => ({ key: target.key, receipt: `receipt-${target.key}` }));
    },
    createTicket: async args => {
      assert.equal(args.requestId, before.idempotencyKey);
      assert.equal(args.title, before.title);
      assert.equal(args.description, before.description);
      assert.deepEqual(args.media.map(file => stored.get(file.key)), ["reviewed", "A", "B"]);
      assert.deepEqual(args.annotations.map(({ mediaIndex, text }) => [mediaIndex, text]), [[0, "Original pin"]]);
      if (++creates <= 2) throw new Error("Create response lost");
      return "recorded-ticket" as Id<"tickets">;
    },
  };

  assert.equal(await draft.submit(deps), false);
  assert.equal(draft.getSnapshot().retryLocked, true);
  draft.setError(new Error("Another form error"));
  draft.renameAttachment(before.items[1].id, "Changed file");
  assert.equal(draft.getSnapshot().items[1].name, "Payment.png");
  draft.setTitle("Changed title");
  draft.setDescription("Changed description");
  draft.remove(before.items[1]);
  draft.reorder([...before.items].reverse());
  draft.addFiles([image("C")]);
  await draft.updateAnnotation({ annotationId: before.annotations[0].id, text: "Changed pin" });
  await draft.deleteAnnotation(before.annotations[0].id);
  assert.equal(draft.applyImageEdit(before.items[0], image("stale edit"), crop), false);
  assert.equal(await draft.submit(deps), true);
  assert.equal(draft.getSnapshot().retryLocked, false);
  assert.equal(preparations, 2);
  const keys = ["stored-0", "stored-1", "stored-2"];
  assert.deepEqual(sends, [{ resumed: false, keys }, { resumed: true, keys }]);
  assert.equal(declarations.length, 2);
  assert.deepEqual(declarations[0], declarations[1]);
  assert.equal(draft.lastSubmittedId, "recorded-ticket");
});

for (const mediaEnabled of [true, false]) {
  test(`retired classification unlocks an uncertain ${mediaEnabled ? "media" : "text-only"} draft after receipt lookup`, async () => {
    const { draft, deps } = fixture();
    if (!mediaEnabled) draft.remove(draft.getSnapshot().items[0]);
    draft.setRoutingClassification({ product: "retired", restricted: false });
    const requestKey = draft.getSnapshot().idempotencyKey;
    let cancellations = 0;
    let failure: unknown = new Error("Response lost");
    const submit = {
      ...deps,
      mediaEnabled,
      cancelUploadIntent: async () => { cancellations++; return { state: "queued" as const }; },
      createTicket: async () => { if (failure) throw failure; return "created-ticket" as Id<"tickets">; },
    };
    try {
      assert.equal(await draft.submit(submit), false);
      assert.equal(draft.getSnapshot().retryLocked, true);
      failure = new ConvexError({ code: "PROJECT_NOT_FOUND" });
      assert.equal(await draft.submit(submit), false);
      assert.equal(draft.getSnapshot().retryLocked, true);
      assert.equal(draft.getSnapshot().idempotencyKey, requestKey);
      assert.equal(cancellations, 0);

      failure = new ConvexError({ code: "UNKNOWN_ROUTING_CODE" });
      assert.equal(await draft.submit(submit), false);
      assert.equal(draft.getSnapshot().retryLocked, false);
      assert.notEqual(draft.getSnapshot().idempotencyKey, requestKey);
      assert.equal(cancellations, mediaEnabled ? 1 : 0);

      draft.setRoutingClassification(undefined);
      assert.equal(draft.getSnapshot().routingClassification, undefined);
      failure = undefined;
      assert.equal(await draft.submit(submit), true);
      assert.equal(draft.lastSubmittedId, "created-ticket");
    } finally {
      draft.dispose();
    }
  });
}

test("invalid prepared upload metadata leaves the draft editable before any intent write", async () => {
  const { draft, deps } = fixture();
  const invalid = new File(["fake image"], `${"a".repeat(256)}.png`, { type: "image/png" });
  draft.addFiles([invalid]);
  const before = draft.getSnapshot();
  let intentCalls = 0;
  const submit = {
    ...deps,
    createUploadIntent: async () => {
      intentCalls++;
      throw new Error("Intent response lost");
    },
  };

  assert.equal(await draft.submit(submit), false);
  assert.match(String(draft.getSnapshot().error), /INVALID_FILE_METADATA/);
  assert.equal(intentCalls, 0);
  assert.equal(draft.getSnapshot().idempotencyKey, before.idempotencyKey);
  assert.equal(draft.getSnapshot().retryLocked, false);
  draft.remove(before.items[1]);
  assert.equal(await draft.submit(deps), true);
});
