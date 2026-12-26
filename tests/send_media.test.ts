// The sender the browser and the Ticket CLI share: what it sends, what it asks
// again and what it gives up on. First with a made-up Worker, then the real one.
import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { smallScale } from "../shared/image-limits";
import { GRANT_HEADER, makeGrant, mediaAddress, PIECE_BYTES, receiptMatches, SMALL_PIXELS } from "../shared/media-pass";
import { MediaRefusedError, mediaTargets, sendMedia, type MediaTarget, type SendMediaOptions, type SendRequest } from "../shared/send-media";
import { sha256Hex } from "../shared/ticket-pages";
import { MEDIA_SECRET, newMediaKey, startAppWorker } from "./app-worker-host";

const now = async () => {};
function outgoing(type = "image/png", size = 100, extra: Partial<MediaTarget> = {}) {
  const key = newMediaKey(), name = `${key}.bin`;
  return { file: new Blob([new Uint8Array(size)], { type }), target: { key, name, size, type, grant: `grant-${key}`, ...extra } };
}
type Call = { method: string; path: string; grant: string };
type Answer = { status: number; body?: unknown };
/** A Worker that stores everything, unless `answer` says otherwise. */
function fakeWorker(answer: (call: Call, options: Parameters<SendRequest>[2]) => Answer | undefined | Promise<Answer | undefined> = () => undefined) {
  const calls: Call[] = [];
  const request: SendRequest = async (method, url, options) => {
    const call = { method, path: url.replace("https://files.example/u/", ""), grant: options.headers[GRANT_HEADER] };
    calls.push(call);
    const given = await answer(call, options);
    return { status: given?.status ?? 200, body: given ? given.body ?? null : { receipt: `receipt-${call.path.split("/")[0]}` } };
  };
  return { calls, request };
}
const send = (files: Parameters<typeof sendMedia>[0], options: Partial<SendMediaOptions> & Pick<SendMediaOptions, "request">) =>
  sendMedia(files, { host: "https://files.example", resumed: false, wait: now, ...options });

test("each file goes to its own name with its own grant, and the receipts keep the order of the files", async () => {
  const files = Array.from({ length: 5 }, (_, index) => outgoing("image/png", 100 + index));
  let running = 0, most = 0;
  const worker = fakeWorker(async call => {
    most = Math.max(most, ++running);
    // The first file is the slowest.
    await new Promise(resolve => setTimeout(resolve, call.path === files[0].target.key ? 30 : 1));
    running--;
    return undefined;
  });
  assert.deepEqual(await send(files, { request: worker.request }), files.map(({ target }) => ({ key: target.key, receipt: `receipt-${target.key}` })));
  assert.deepEqual(worker.calls.map(call => [call.method, call.path, call.grant]).sort(), files.map(({ target }) => ["PUT", target.key, target.grant]).sort());
  assert.equal(most, 3, "a few at a time");
});

test("a used upload has its receipts, so nothing is sent", async () => {
  const worker = fakeWorker(), { file, target } = outgoing();
  assert.deepEqual(await send([{ file, target: { ...target, grant: undefined, receipt: "kept" } }], { request: worker.request, resumed: true }), [{ key: target.key, receipt: "kept" }]);
  assert.deepEqual(worker.calls, []);
});

test("a resumed upload asks first and does not send what is there", async () => {
  const stored = outgoing(), missing = outgoing();
  const worker = fakeWorker(call => call.method === "GET" && call.path === missing.target.key ? { status: 404 } : undefined);
  const receipts = await send([stored, missing], { request: worker.request, resumed: true, small: async () => new Blob(["small"]) });
  assert.deepEqual(receipts.map(item => item.key), [stored.target.key, missing.target.key]);
  const about = (key: string) => worker.calls.filter(call => call.path.startsWith(key)).map(call => `${call.method} ${call.path.slice(key.length)}`).sort();
  assert.deepEqual(about(stored.target.key), ["GET "]);
  assert.deepEqual(about(missing.target.key), ["GET ", "PUT ", "PUT /small"]);
});

test("a refused file stops everything at once and is not tried again", async () => {
  for (const [status, type, message] of [
    [403, "image/png", "UPLOAD_NOT_ALLOWED"], [413, "video/mp4", "UPLOAD_NOT_ALLOWED"],
    [422, "image/png", "IMAGE_INVALID"], [422, "video/mp4", "VIDEO_INVALID"],
  ] as const) {
    const refused = outgoing(type), others = Array.from({ length: 5 }, () => outgoing());
    const stopped: boolean[] = [], waits: number[] = [];
    const worker = fakeWorker(async (call, { signal }) => {
      if (call.path === refused.target.key) return { status };
      // The others are still on their way when the refusal arrives.
      await new Promise<void>(resolve => signal!.addEventListener("abort", () => resolve(), { once: true }));
      stopped.push(true);
      throw signal!.reason;
    });
    await assert.rejects(send([refused, ...others], { request: worker.request, wait: async ms => { waits.push(ms); } }),
      error => error instanceof MediaRefusedError && error.status === status && error.message === message);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(worker.calls.length, 3, "the waiting files never start");
    assert.equal(stopped.length, 2);
    assert.deepEqual(waits, []);
  }
});

test("a busy or failing Worker and a lost connection are tried again, a little later each time", async () => {
  const waits: number[] = [], wait = async (ms: number) => { waits.push(ms); };
  const trouble = [{ status: 503 }, { status: 429 }, "lost", { status: 500 }] as const;
  let tries = 0;
  const worker = fakeWorker(() => {
    const next = trouble[tries++];
    if (next === "lost") throw new Error("Upload connection lost");
    return next;
  });
  const file = outgoing();
  assert.equal((await send([file], { request: worker.request, wait }))[0].receipt, `receipt-${file.target.key}`);
  assert.equal(worker.calls.length, 5);
  assert.deepEqual(waits, [500, 1_500, 4_000, 10_000]);

  const down = fakeWorker(() => ({ status: 503 }));
  await assert.rejects(send([outgoing()], { request: down.request }), /Upload answered 503/);
  assert.equal(down.calls.length, 5);
  const lost = new Error("Upload connection lost"), offline = fakeWorker(() => { throw lost; });
  await assert.rejects(send([outgoing()], { request: offline.request }), error => error === lost);
  assert.equal(offline.calls.length, 5);
});

test("cancelling ends the wait between tries and the request on its way", async () => {
  const reason = new DOMException("Aborted", "AbortError");
  // The sender's own wait: without the cancel this would take sixteen seconds.
  const waiting = new AbortController(), busy = fakeWorker(() => { setTimeout(() => waiting.abort(reason), 10); return { status: 503 }; });
  const started = Date.now();
  await assert.rejects(sendMedia([outgoing()], { host: "https://files.example", resumed: false, request: busy.request, signal: waiting.signal }), error => error === reason);
  assert.ok(Date.now() - started < 400);
  assert.equal(busy.calls.length, 1);

  const sending = new AbortController(), held = fakeWorker((_call, { signal }) => new Promise((_resolve, reject) => {
    signal!.addEventListener("abort", () => reject(signal!.reason), { once: true });
    setImmediate(() => sending.abort(reason));
  }));
  await assert.rejects(send([outgoing()], { request: held.request, signal: sending.signal }), error => error === reason);
  assert.equal(held.calls.length, 1);

  const already = fakeWorker();
  await assert.rejects(send([outgoing()], { request: already.request, signal: sending.signal }), error => error === reason);
  assert.deepEqual(already.calls, []);
});

test("the small copy fills a picture in a chat, is never larger than the photo, and always fits the store", () => {
  const size = (width: number, height: number) => [width, height].map(side => Math.round(side * smallScale(width, height)));
  assert.deepEqual(size(1920, 1440), [427, 320]);
  assert.deepEqual(size(1080, 1920), [320, 569]);
  assert.deepEqual(size(200, 100), [200, 100]);
  assert.deepEqual(size(400, 4000), [64, SMALL_PIXELS]);
});

test("a small picture goes beside its file, and the file also goes without it", async () => {
  const small = async () => new Blob(["small"]);
  for (const [make, answer] of [
    [async () => { throw new Error("No picture"); }, undefined],
    [async () => undefined, undefined],
    [small, { status: 413 }],
    [small, { status: 503 }],
    [small, "lost"],
  ] as const) {
    const file = outgoing();
    const worker = fakeWorker(call => {
      if (!call.path.endsWith("/small")) return undefined;
      if (answer === "lost") throw new Error("Upload connection lost");
      return answer;
    });
    assert.deepEqual(await send([file], { request: worker.request, small: make }), [{ key: file.target.key, receipt: `receipt-${file.target.key}` }]);
  }
  const file = outgoing(), worker = fakeWorker(), types: string[] = [];
  await send([file], { request: worker.request, small: async (_blob, type) => { types.push(type); return new Blob(["small"]); } });
  assert.deepEqual(types, ["image/png"]);
  assert.deepEqual(worker.calls.map(call => [call.path, call.grant]).sort(), [[file.target.key, file.target.grant], [`${file.target.key}/small`, file.target.grant]]);
});

test("progress never goes back and ends at 100", async () => {
  const seen: number[] = [];
  let tries = 0;
  const worker = fakeWorker((_call, { body, onBytes }) => {
    const size = (body as Blob).size;
    onBytes!(size * 0.8);
    // The line drops and the file starts again.
    if (++tries === 1) throw new Error("Upload connection lost");
    onBytes!(size * 0.1);
    onBytes!(size);
    return undefined;
  });
  await send([outgoing("image/png", 1_000)], { request: worker.request, onProgress: percent => seen.push(percent) });
  assert.deepEqual(seen, [80, 100]);
});

test("a file in pieces counts once: progress does not run ahead of the other files", async () => {
  const video = outgoing("video/mp4", PIECE_BYTES + 1), other = outgoing("video/mp4", PIECE_BYTES);
  const seen: number[] = [];
  let videoDone!: () => void;
  const finished = new Promise<void>(resolve => { videoDone = resolve; });
  let beforeOther: number | undefined;
  const worker = fakeWorker(async (call, { body, onBytes }) => {
    if (call.path === other.target.key) {
      // Nothing of this file is gone until the long one is there.
      await finished;
      await new Promise(resolve => setImmediate(resolve));
      beforeOther = seen.at(-1);
      onBytes!((body as Blob).size);
      return undefined;
    }
    if (call.path.endsWith("/pieces")) return { status: 201, body: { upload: "u1" } };
    if (call.path.includes("/pieces/")) return { status: 200, body: { etag: call.path } };
    videoDone();
    return undefined;
  });
  await send([video, other], { request: worker.request, onProgress: percent => seen.push(percent) });
  assert.equal(beforeOther, 50, `shown so far: ${seen.join(", ")}`);
  assert.equal(seen.at(-1), 100);
});

test("files are paired with where they go by name, size and type", () => {
  const file = (name: string, size = 1, type = "image/png") => ({ name, size, type });
  const target = (key: string, name: string, size = 1, type = "image/png") => ({ key, name, size, type });
  const targets = [target("a", "one.png"), target("b", "two.png"), target("c", "one.png"), target("d", "one.png", 2)];
  assert.deepEqual(mediaTargets([file("two.png"), file("one.png", 2), file("one.png"), file("one.png")], targets).map(item => item.key), ["b", "d", "a", "c"]);
  for (const wrong of [[file("three.png")], [file("two.png"), file("two.png")], [file("two.png", 1, "image/webp")]]) {
    assert.throws(() => mediaTargets(wrong, targets), /UPLOAD_INCOMPLETE/);
  }
});

// ---------------------------------------------------------------------------
// The real app Worker

let host: Awaited<ReturnType<typeof startAppWorker>>;
before(async () => { host = await startAppWorker(); host.convex.readers.add("session1/ticket1"); });
after(() => host.stop());

/** A file that starts like a phone video. Every byte depends on its place, so a wrong part shows. */
function videoBytes(size: number) {
  const bytes = new Uint8Array(size);
  for (let index = 0; index < size; index++) bytes[index] = (index * 31 + (index >> 8)) & 255;
  bytes.set([0, 0, 0, 24, ...Buffer.from("ftypmp42")]);
  return bytes;
}
async function video(size: number) {
  const bytes = videoBytes(size), key = newMediaKey();
  const grant = await makeGrant(MEDIA_SECRET, { key, size, type: "video/mp4", until: Math.floor(Date.now() / 1000) + 600 });
  return { bytes, key, file: new Blob([bytes], { type: "video/mp4" }), target: { key, name: "clip.mp4", size, type: "video/mp4", grant } };
}
/** `fetch` to the real Worker. `drop` loses a request, before or after the Worker got it. */
function line(drop: (step: string) => "before" | "after" | undefined = () => undefined) {
  const steps: string[] = [];
  const request: SendRequest = async (method, url, { headers, body, signal, onBytes }) => {
    const step = `${method} ${new URL(url).pathname.split("/").slice(3).join("/")}`;
    steps.push(step);
    const lost = drop(step);
    if (lost === "before") throw new Error("Upload connection lost");
    const response = await fetch(url, { method, headers, body, signal });
    const answer = { status: response.status, body: await response.json().catch(() => null) };
    if (lost === "after") throw new Error("Upload connection lost");
    onBytes?.((body as Blob).size);
    return answer;
  };
  return { steps, request };
}
const real = (files: Parameters<typeof sendMedia>[0], options: Partial<SendMediaOptions> & Pick<SendMediaOptions, "request">) =>
  sendMedia(files, { host: host.url, resumed: false, wait: now, ...options });
async function assertStored(item: Awaited<ReturnType<typeof video>>, stored: { key: string; receipt: string }) {
  assert.equal(stored.key, item.key);
  assert.ok(await receiptMatches(MEDIA_SECRET, item.key, stored.receipt));
  const response = await fetch(host.url + await mediaAddress(MEDIA_SECRET, { session: "session1", ticket: "ticket1" }, item.key));
  assert.equal(await sha256Hex(new Uint8Array(await response.arrayBuffer())), await sha256Hex(item.bytes));
}

test("a whole file arrives at the real Worker", async () => {
  const item = await video(2_000), seen: number[] = [], to = line();
  const [stored] = await real([item], { request: to.request, onProgress: percent => seen.push(percent) });
  await assertStored(item, stored);
  assert.deepEqual(to.steps, ["PUT "]);
  assert.equal(seen.at(-1), 100);
});

test("a long file arrives in pieces, and a lost piece or lost last answer is asked again", async () => {
  const item = await video(PIECE_BYTES * 2 + 1_234), seen: number[] = [], lost = new Set<string>();
  const to = line(step => {
    const which = step.startsWith("PUT pieces/2") ? "before" : step.startsWith("POST finish") ? "after" : undefined;
    if (!which || lost.has(which)) return undefined;
    lost.add(which);
    return which;
  });
  const [stored] = await real([item], { request: to.request, onProgress: percent => seen.push(percent) });
  await assertStored(item, stored);
  assert.deepEqual(to.steps.map(step => step.split("?")[0]).sort(), ["POST finish", "POST finish", "POST pieces", "PUT pieces/1", "PUT pieces/2", "PUT pieces/2", "PUT pieces/3"]);
  assert.deepEqual(seen, [...seen].sort((a, b) => a - b));
  assert.equal(seen.at(-1), 100);
});

/** Sends until the last piece, which never gets through. The two before it arrive. */
async function stopAtLastPiece(item: Awaited<ReturnType<typeof video>>) {
  let arrived = 0, both!: () => void;
  const two = new Promise<void>(resolve => { both = resolve; });
  const to = line();
  const request: SendRequest = async (method, url, options) => {
    if (url.includes("/pieces/3")) { await two; throw new Error("Upload connection lost"); }
    const answer = await to.request(method, url, options);
    // The sender has the answer by the next turn.
    if (url.includes("/pieces/") && ++arrived === 2) setImmediate(both);
    return answer;
  };
  await assert.rejects(real([item], { request }), /Upload connection lost/);
}

test("pressing send again sends only the piece that is missing", async () => {
  const item = await video(PIECE_BYTES * 2 + 1_234);
  await stopAtLastPiece(item);
  const to = line(), seen: number[] = [];
  const [stored] = await real([item], { request: to.request, resumed: true, onProgress: percent => seen.push(percent) });
  await assertStored(item, stored);
  assert.deepEqual(to.steps.map(step => step.split("?")[0]), ["GET ", "PUT pieces/3", "POST finish"]);
  assert.equal(seen.at(-1), 100);
});

test("pieces the Worker cannot put together are all sent again the next time", async () => {
  const item = await video(PIECE_BYTES + 10), steps: string[] = [];
  let broken = true;
  const request: SendRequest = async (method, url) => {
    const step = url.split(`${item.key}/`)[1]?.split("?")[0] ?? "";
    steps.push(step);
    if (step === "pieces") return { status: 201, body: { upload: "u1" } };
    if (step === "finish") return broken ? { status: 503, body: null } : { status: 200, body: { receipt: "receipt" } };
    return step ? { status: 200, body: { etag: step } } : { status: 404, body: null };
  };
  await assert.rejects(real([item], { request }), /Upload answered 503/);
  steps.length = 0;
  broken = false;
  await real([item], { request, resumed: true });
  assert.deepEqual(steps.sort(), ["", "finish", "pieces", "pieces/1", "pieces/2"]);
});

test("a piece for a file that is already whole answers 409, and the receipt comes all the same", async () => {
  const item = await video(PIECE_BYTES * 2 + 1_234);
  await stopAtLastPiece(item);
  // The same upload finishes elsewhere, for example from a second window.
  const headers = { [GRANT_HEADER]: item.target.grant }, at = `${host.url}/u/${item.key}`;
  const { upload } = await (await fetch(`${at}/pieces`, { method: "POST", headers })).json() as { upload: string };
  const etags: string[] = [];
  for (const number of [1, 2, 3]) {
    const response = await fetch(`${at}/pieces/${number}?upload=${encodeURIComponent(upload)}`, { method: "PUT", headers, body: item.file.slice((number - 1) * PIECE_BYTES, number * PIECE_BYTES) });
    etags.push((await response.json() as { etag: string }).etag);
  }
  assert.equal((await fetch(`${at}/finish?upload=${encodeURIComponent(upload)}`, { method: "POST", headers, body: JSON.stringify(etags) })).status, 200);

  const statuses: number[] = [], to = line();
  const [stored] = await real([item], { request: async (method, url, options) => { const answer = await to.request(method, url, options); statuses.push(answer.status); return answer; } });
  await assertStored(item, stored);
  assert.deepEqual(to.steps.map(step => step.split("?")[0]), ["PUT pieces/3", "POST finish"]);
  assert.deepEqual(statuses, [409, 200]);
});
