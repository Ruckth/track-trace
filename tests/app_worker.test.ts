// The app Worker is the only door to the photos and videos of Tickets. These
// checks run it in Cloudflare's own engine.
import assert from "node:assert/strict";
import { request as httpRequest } from "node:http";
import test, { after, before } from "node:test";
import sharp from "sharp";
import { deleteMedia, newLineFile, storeChatFile, storeLineFile } from "../convex/domain/media_files";
import { GRANT_HEADER, makeGrant, mediaAddress, PIECE_BYTES, readGrant, readMediaAddress, receiptMatches, smallAddress, SMALL_PIXELS } from "../shared/media-pass";
import { isOtherContent, signRequest } from "../shared/signing";
import { sha256Hex } from "../shared/ticket-pages";
import { MEDIA_SECRET, newMediaKey, startAppWorker } from "./app-worker-host";

let host: Awaited<ReturnType<typeof startAppWorker>>;
before(async () => { host = await startAppWorker({ rememberSeconds: 1 }); });
after(() => host.stop());

const viewer = { session: "session1", ticket: "ticket1" };
/** A copy with one byte changed. */
function changed(bytes: Uint8Array, at: number, value: number) {
  const copy = new Uint8Array(bytes);
  copy[at] = value;
  return copy;
}
const soon = () => Math.floor(Date.now() / 1000) + 600;
const picture = async (width = 32, height = 24, type: "webp" | "png" = "webp") => new Uint8Array(await sharp({ create: { width, height, channels: 3, background: "#3366cc" } }).toFormat(type).toBuffer());
/** A file that starts like a phone video. Every byte depends on its place, so a wrong part shows. */
function video(size: number) {
  const bytes = new Uint8Array(size);
  for (let index = 0; index < size; index++) bytes[index] = (index * 31 + (index >> 8)) & 255;
  bytes.set([0, 0, 0, 24, ...Buffer.from("ftypmp42")]);
  return bytes;
}
async function granted(size: number, type: string, key = newMediaKey(), until = soon()) {
  return { key, headers: { [GRANT_HEADER]: await makeGrant(MEDIA_SECRET, { key, size, type, until }) } };
}
const put = (path: string, headers: Record<string, string>, body: Uint8Array) => fetch(`${host.url}/u/${path}`, { method: "PUT", headers, body: body as BodyInit });
async function store(bytes: Uint8Array, type = "image/webp") {
  const { key, headers } = await granted(bytes.length, type);
  const response = await put(key, headers, bytes);
  assert.equal(response.status, 200);
  assert.ok(await receiptMatches(MEDIA_SECRET, key, (await response.json() as { receipt: string }).receipt));
  return { key, headers };
}
const open = async (key: string, who = viewer) => host.url + await mediaAddress(MEDIA_SECRET, who, key);
const bytesOf = async (response: Response) => new Uint8Array(await response.arrayBuffer());

test("a stored photo opens for the person who may read the Ticket, and stays in their browser", async () => {
  host.convex.readers.add("session1/ticket1");
  const photo = await picture(), { key } = await store(photo), address = await open(key);
  assert.equal(address, await open(key), "the address does not change, or the browser would download again");
  const response = await fetch(address);
  assert.equal(response.status, 200);
  assert.deepEqual(await bytesOf(response), photo);
  for (const [name, value] of Object.entries({
    "content-type": "image/webp", "content-length": String(photo.length), "cache-control": "private, max-age=604800, immutable", "x-content-type-options": "nosniff",
    "content-security-policy": "default-src 'none'; sandbox; frame-ancestors 'none'", "cross-origin-resource-policy": "same-origin", "referrer-policy": "no-referrer",
  })) assert.equal(response.headers.get(name), value, name);
  assert.equal((await fetch(address, { headers: { "if-none-match": response.headers.get("etag")! } })).status, 304);
  assert.equal((await fetch(address, { method: "HEAD" })).headers.get("content-length"), String(photo.length));
  assert.equal((await fetch(address, { method: "POST" })).status, 405);
});

test("the small picture stands in lists; without one the photo stands for itself", async () => {
  host.convex.readers.add("session1/ticket1");
  const photo = await picture(400, 300), small = await picture(160, 120), { key, headers } = await granted(photo.length, "image/webp");
  assert.equal((await put(`${key}/small`, headers, small)).status, 204);
  assert.equal((await put(key, headers, photo)).status, 200);
  assert.deepEqual(await bytesOf(await fetch(smallAddress(await open(key)))), small);
  const alone = await store(photo);
  assert.deepEqual(await bytesOf(await fetch(smallAddress(await open(alone.key)))), photo);
  const head = await fetch(smallAddress(await open(alone.key)), { method: "HEAD" });
  assert.deepEqual([head.status, head.headers.get("content-length")], [200, String(photo.length)]);
  const clip = await store(video(1_000), "video/mp4");
  for (const method of ["GET", "HEAD"]) assert.equal((await fetch(smallAddress(await open(clip.key)), { method })).status, 404, "a video is not a picture");
});

test("a changed address, another person and another Ticket get nothing", async () => {
  host.convex.readers.add("session1/ticket1");
  const { key } = await store(await picture()), other = await store(await picture()), address = await open(key);
  const asked = host.convex.asked;
  for (const wrong of [
    address.replace(key, other.key), address.replace("session1", "session2"), address.replace("ticket1", "ticket2"), address.replace(/\/file$/, "/../../secret"),
    address.replace(/\/file$/, "/large"), `${address}/more`, `${host.url}/m/${key}/file`, `${host.url}/m/x.y.z/${key}/file`,
  ]) assert.equal((await fetch(wrong)).status, 404, wrong);
  assert.equal(await (await fetch(`${host.url}/media/${key}/file`)).text(), "start page for /", "its name in the bucket is no address");
  assert.equal(host.convex.asked, asked, "Convex is not asked about a made-up address");
  assert.equal((await fetch(await open(key, { session: "session3", ticket: "ticket1" }))).status, 404);
  assert.equal((await fetch(await open(newMediaKey()))).status, 404);
});

test("access ends when Convex says so, and a failing Convex does not open anything", async () => {
  const who = { session: "session9", ticket: "ticket9" };
  const { key } = await store(await picture()), address = await open(key, who);
  assert.equal((await fetch(address)).status, 404);
  host.convex.readers.add("session9/ticket9");
  await new Promise(resolve => setTimeout(resolve, 1_100));
  assert.equal((await fetch(address)).status, 200);
  const asked = host.convex.asked;
  assert.equal((await fetch(address)).status, 200);
  assert.equal(host.convex.asked, asked, "a yes is remembered");
  host.convex.readers.delete("session9/ticket9");
  await new Promise(resolve => setTimeout(resolve, 1_100));
  const refused = await fetch(address);
  assert.deepEqual([refused.status, refused.headers.get("cache-control")], [404, "no-store"]);
  for (const answer of [500, 403, 302]) {
    host.convex.answer = answer;
    const closed = await fetch(await open(key, { session: `down${answer}`, ticket: "ticket9" }));
    assert.deepEqual([closed.status, closed.headers.get("cache-control")], [503, "no-store"]);
  }
  host.convex.answer = undefined;
  assert.equal(host.convex.unsigned, 0);
});

test("a player gets the parts of a video it asks for", async () => {
  host.convex.readers.add("session1/ticket1");
  const clip = video(5_000), { key } = await store(clip, "video/mp4"), address = await open(key);
  const part = async (range: string) => { const response = await fetch(address, { headers: { range } }); return [response.status, response.headers.get("content-range"), await bytesOf(response)] as const; };
  assert.deepEqual(await part("bytes=0-99"), [206, "bytes 0-99/5000", clip.subarray(0, 100)]);
  assert.deepEqual(await part("bytes=4900-"), [206, "bytes 4900-4999/5000", clip.subarray(4_900)]);
  assert.deepEqual(await part("bytes=-10"), [206, "bytes 4990-4999/5000", clip.subarray(4_990)]);
  assert.deepEqual(await part("bytes=4990-9999"), [206, "bytes 4990-4999/5000", clip.subarray(4_990)]);
  assert.deepEqual((await part("bytes=5000-")).slice(0, 2), [416, "bytes */5000"]);
  assert.deepEqual((await part("bytes=1-2,4-5"))[0], 200);
  assert.equal((await fetch(address)).headers.get("accept-ranges"), "bytes");
});

test("a grant stores one file: this name, size, type and time", async () => {
  const photo = await picture(), { key, headers } = await granted(photo.length, "image/webp");
  assert.equal((await put(newMediaKey(), headers, photo)).status, 403);
  assert.equal((await put(key, {}, photo)).status, 403);
  assert.equal((await put(key, { [GRANT_HEADER]: headers[GRANT_HEADER].slice(0, -2) + "xx" }, photo)).status, 403);
  assert.equal((await put(key, (await granted(photo.length, "image/webp", key, Math.floor(Date.now() / 1000) - 1)).headers, photo)).status, 403);
  assert.equal((await put(key, headers, new Uint8Array([...photo, 0]))).status, 400);
  assert.equal((await put(key, headers, changed(photo, 0, 0))).status, 422);
  // Real bytes under another name are refused: the grant says PNG, the file is WebP.
  const wrong = await granted(photo.length, "image/png");
  assert.equal((await put(wrong.key, wrong.headers, photo)).status, 422);
  const page = new TextEncoder().encode("<!doctype html><script>alert(1)</script>"), html = await granted(page.length, "text/html"), clip = await granted(page.length, "video/mp4");
  assert.equal((await put(html.key, html.headers, page)).status, 403);
  assert.equal((await put(clip.key, clip.headers, page)).status, 422);
  // Camera data inside a photo never gets stored.
  const camera = new Uint8Array(await sharp(photo).withExif({ IFD0: { Copyright: "somebody" } }).webp().toBuffer()), exif = await granted(camera.length, "image/webp");
  assert.equal((await put(exif.key, exif.headers, camera)).status, 422);
  const stored = await host.names();
  for (const name of [key, wrong.key, html.key, clip.key, exif.key]) assert.ok(!stored.some(item => item.includes(name)));
});

test("a stored file never changes, and its receipt can be fetched again", async () => {
  host.convex.readers.add("session1/ticket1");
  const first = await picture(32, 24), { key, headers } = await granted(first.length, "image/webp");
  assert.equal((await fetch(`${host.url}/u/${key}`, { headers })).status, 404);
  assert.equal((await put(key, headers, first)).status, 200);
  const second = changed(first, first.length - 1, first[first.length - 1] ^ 1);
  assert.equal((await put(key, headers, second)).status, 200, "sending again is fine");
  assert.deepEqual(await bytesOf(await fetch(await open(key))), first);
  const again = await fetch(`${host.url}/u/${key}`, { headers });
  assert.ok(await receiptMatches(MEDIA_SECRET, key, (await again.json() as { receipt: string }).receipt));
  assert.ok(!await receiptMatches(MEDIA_SECRET, newMediaKey(), await (await fetch(`${host.url}/u/${key}`, { headers })).json().then(body => (body as { receipt: string }).receipt)));
});

test("an upright photo is stored at 1440 × 1920, and nothing longer than 1920 px on a side", async () => {
  await store(await picture(1440, 1920));
  for (const long of [await picture(20, 1921), await picture(1921, 20)]) {
    const { key, headers } = await granted(long.length, "image/webp");
    assert.equal((await put(key, headers, long)).status, 422);
  }
});

test("a small picture must be a picture, and small", async () => {
  const { key, headers } = await granted(1_000, "video/mp4");
  assert.equal((await put(`${key}/small`, headers, new TextEncoder().encode("<svg/>"))).status, 422);
  assert.equal((await put(`${key}/small`, headers, await picture(SMALL_PIXELS + 1, 10))).status, 422);
  assert.equal((await put(`${key}/small`, headers, new Uint8Array(200_000))).status, 413);
  assert.equal((await put(`${key}/small/more`, headers, await picture())).status, 404);
  assert.equal((await put(`${key}/small`, headers, await picture(480, 270))).status, 204);
});

test("a long video arrives in pieces, and one lost piece is sent again", async () => {
  host.convex.readers.add("session1/ticket1");
  const clip = video(PIECE_BYTES * 2 + 1_234), { key, headers } = await granted(clip.length, "video/quicktime");
  assert.equal((await put(key, headers, clip.subarray(0, 100))).status, 413, "too long for one piece");
  const post = (path: string, body?: string) => fetch(`${host.url}/u/${key}/${path}`, { method: "POST", headers, body });
  const start = await post("pieces");
  assert.equal(start.status, 201);
  const { upload } = await start.json() as { upload: string }, query = `?upload=${encodeURIComponent(upload)}`;
  const piece = (number: number, body = clip.subarray((number - 1) * PIECE_BYTES, number * PIECE_BYTES)) => put(`${key}/pieces/${number}${query}`, headers, body);
  assert.equal((await piece(1, clip.subarray(0, 100))).status, 400, "a short piece");
  assert.equal((await piece(4, clip.subarray(0, 1_234))).status, 400, "a piece too many");
  const etags: string[] = [];
  for (const number of [3, 1, 2, 2]) {
    const response = await piece(number);
    assert.equal(response.status, 200);
    etags[number - 1] = (await response.json() as { etag: string }).etag;
  }
  assert.equal((await post(`finish${query}`, JSON.stringify(etags.slice(1)))).status, 400);
  const done = await post(`finish${query}`, JSON.stringify(etags));
  assert.equal(done.status, 200);
  assert.ok(await receiptMatches(MEDIA_SECRET, key, (await done.json() as { receipt: string }).receipt));
  assert.deepEqual(await sha256Hex(await bytesOf(await fetch(await open(key)))), await sha256Hex(clip));
  assert.equal((await post(`finish${query}`, JSON.stringify(etags))).status, 200, "a lost answer can be asked for again");
  assert.equal((await post("pieces")).status, 200, "nothing starts over a stored file");
});

test("a video has one upload, so another one can never take its place", async () => {
  const { key, headers } = await granted(PIECE_BYTES + 10, "video/mp4");
  const start = async () => (await (await fetch(`${host.url}/u/${key}/pieces`, { method: "POST", headers })).json() as { upload: string }).upload;
  const uploads = [...await Promise.all([start(), start(), start()]), await start()];
  assert.equal(new Set(uploads).size, 1);
  assert.ok(uploads[0]);
  // A short video goes in one piece only.
  const short = await granted(PIECE_BYTES, "video/mp4");
  assert.equal((await fetch(`${host.url}/u/${short.key}/pieces`, { method: "POST", headers: short.headers })).status, 400);
  // The note about the upload is nobody's to open.
  assert.equal((await fetch((await open(key)).replace(/file$/, "upload"))).status, 404);
});

test("a file whose last bytes are held back until its grant ended is not stored", async () => {
  const bytes = video(5_000), { key, headers } = await granted(bytes.length, "video/mp4", newMediaKey(), Math.floor(Date.now() / 1000) + 2);
  const status = await new Promise<number>((resolve, reject) => {
    const request = httpRequest(`${host.url}/u/${key}`, { method: "PUT", headers: { ...headers, "content-length": bytes.length } }, response => { response.resume(); resolve(response.statusCode!); });
    request.on("error", reject);
    request.write(bytes.subarray(0, 100));
    setTimeout(() => request.end(bytes.subarray(100)), 2_500);
  });
  assert.equal(status, 400);
  assert.ok(!(await host.names()).some(name => name.includes(key)));
});

test("no receipt for a stored file that is not the video it should be", async () => {
  const { key, headers } = await granted(64, "video/mp4");
  await host.bucket.put(`media/${key}/file`, new Uint8Array(64).fill(65) as never);
  assert.equal((await fetch(`${host.url}/u/${key}`, { headers })).status, 422);
});

test("only other content than what was signed is a final no", () => {
  assert.equal(isOtherContent(new Error("put: The SHA-256 checksum you specified did not match what we received. (10037)")), true);
  assert.equal(isOtherContent(new Error("put: We encountered an internal error. Please try again. (10001)")), false);
});

test("pieces that are not a video leave nothing behind", async () => {
  const clip = video(PIECE_BYTES + 10).fill(65, 0, 16), { key, headers } = await granted(clip.length, "video/mp4");
  const { upload } = await (await fetch(`${host.url}/u/${key}/pieces`, { method: "POST", headers })).json() as { upload: string }, query = `?upload=${encodeURIComponent(upload)}`;
  const etags = [];
  for (const number of [1, 2]) etags.push((await (await put(`${key}/pieces/${number}${query}`, headers, clip.subarray((number - 1) * PIECE_BYTES, number * PIECE_BYTES))).json() as { etag: string }).etag);
  assert.equal((await fetch(`${host.url}/u/${key}/finish${query}`, { method: "POST", headers, body: JSON.stringify(etags) })).status, 422);
  assert.ok(!(await host.names()).some(name => name.includes(key)));
});

test("only Convex removes files, and both sizes go", async () => {
  const photo = await picture(), { key, headers } = await store(photo), kept = await store(photo);
  await put(`${key}/small`, headers, photo);
  const remove = async (keys: unknown, secret = MEDIA_SECRET, sent = keys) => {
    const body = JSON.stringify(sent), sha256 = await sha256Hex(new TextEncoder().encode(JSON.stringify(keys)));
    return (await fetch(`${host.url}/files`, { method: "DELETE", body, headers: await signRequest(secret, { method: "DELETE", path: "/files", sha256, type: "application/json" }) })).status;
  };
  assert.equal(await remove([key], "another-secret-of-enough-length-0123456789"), 403);
  assert.equal(await remove([newMediaKey()], MEDIA_SECRET, [key]), 422);
  for (const wrong of [["../x"], [key, 1], "x", { key }]) assert.equal(await remove(wrong), 400);
  assert.equal((await fetch(`${host.url}/files`)).status, 404);
  assert.equal(await remove([key]), 204);
  assert.equal(await remove([key]), 204, "removing twice is fine");
  const stored = await host.names();
  assert.ok(!stored.some(name => name.includes(key)) && stored.includes(`media/${kept.key}/file`));
});

test("a screenshot from LINE opens only with a staff sign-in that Convex accepts, every time", async () => {
  Object.assign(process.env, { MEDIA_FILES_URL: host.url, MEDIA_FILES_SECRET: MEDIA_SECRET });
  const photo = new Uint8Array(await picture(40, 30, "png")), key = newLineFile(), sha256 = await sha256Hex(photo);
  await storeLineFile(key, { bytes: photo, sha256, contentType: "image/png" });
  assert.ok((await host.names()).includes(key));
  const look = (path: string, authorization?: string, method = "GET") => fetch(`${host.url}/l/${path}`, { method, headers: authorization ? { authorization } : {} });
  host.convex.line.set("shot1?revision=2", { status: 200, body: { key } });
  host.convex.asked = 0;
  for (let i = 0; i < 2; i++) {
    const response = await look("shot1?revision=2", "Bearer staff");
    assert.deepEqual([response.status, response.headers.get("content-type"), response.headers.get("cache-control"), response.headers.get("content-security-policy")],
      [200, "image/png", "no-store", "default-src 'none'; sandbox; frame-ancestors 'none'"]);
    assert.deepEqual(await bytesOf(response), photo);
  }
  assert.equal(host.convex.asked, 2, "a yes is never remembered");
  assert.equal((await look("shot1?revision=2")).status, 401);
  assert.equal(host.convex.asked, 2, "without a sign-in nobody is asked");
  const other = await look("shot1?revision=2", "Bearer customer");
  assert.deepEqual([other.status, await other.json()], [401, { ok: false, code: "SESSION_EXPIRED" }]);
  // Every reason Convex gives reaches the app as it is.
  for (const [status, code] of [[403, "STAFF_ONLY"], [404, "MEDIA_UNAVAILABLE"], [409, "MEDIA_REVISION_MISMATCH"], [410, "MEDIA_WITHDRAWN"]] as const) {
    host.convex.line.set("shot1", { status, body: { ok: false, code } });
    const refused = await look("shot1", "Bearer staff");
    assert.deepEqual([refused.status, refused.headers.get("cache-control"), await refused.json()], [status, "no-store", { ok: false, code }]);
  }
  // Convex can only ever name a screenshot, never a customer's photo.
  const { key: ticketPhoto } = await store(await picture());
  for (const name of [`media/${ticketPhoto}/file`, "line/x", ""]) {
    host.convex.line.set("shot2", { status: 200, body: { key: name } });
    assert.equal((await look("shot2", "Bearer staff")).status, 404, name);
  }
  host.convex.line.set("shot3", { status: 500, body: {} });
  assert.equal((await look("shot3", "Bearer staff")).status, 503);
  for (const path of ["", "a/b", "A.b"]) assert.equal((await look(path, "Bearer staff")).status, 400, path);
  assert.equal((await look("shot1?revision=2", "Bearer staff", "POST")).status, 405);

  await assert.rejects(storeLineFile(newLineFile(), { bytes: photo, sha256: "0".repeat(64), contentType: "image/png" }), /MEDIA_NOT_STORED: 422/);
  await assert.rejects(storeLineFile(newLineFile(), { bytes: photo, sha256, contentType: "text/html" }), /MEDIA_NOT_STORED: 400/);
  await assert.rejects(storeLineFile(`media/${newMediaKey()}/file`, { bytes: photo, sha256, contentType: "image/png" }), /MEDIA_NOT_STORED: 400/);
  assert.equal((await fetch(`${host.url}/files/${key}`, { method: "PUT", body: photo, headers: { "content-type": "image/png" } })).status, 403);
  await deleteMedia([key]);
  assert.ok(!(await host.names()).includes(key));
  assert.equal((await look("shot1?revision=2", "Bearer staff")).status, 404);
});

test("a picture for a LINE group opens to anyone, only while Convex says so, and nothing else is open there", async () => {
  Object.assign(process.env, { MEDIA_FILES_URL: host.url, MEDIA_FILES_SECRET: MEDIA_SECRET });
  const jpeg = async (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: "#3366cc" } }).jpeg();
  const photo = new Uint8Array(await (await jpeg(1024, 768)).toBuffer()), name = newMediaKey();
  await storeChatFile(name, photo);
  assert.ok((await host.names()).includes(`chat/${name}`));
  const address = `${host.url}/v1/chat-picture/${name}.jpg`;
  // Stored and not chosen: closed.
  assert.equal((await fetch(address)).status, 404);
  host.convex.open.add(name);
  const shown = await fetch(address);
  assert.equal(shown.status, 200);
  assert.deepEqual(await bytesOf(shown), photo);
  for (const [header, value] of Object.entries({
    "content-type": "image/jpeg", "content-length": String(photo.length), "x-content-type-options": "nosniff", "cache-control": "public, max-age=600",
    "cross-origin-resource-policy": "cross-origin", "content-security-policy": "default-src 'none'; sandbox; frame-ancestors 'none'", "referrer-policy": "no-referrer", "x-robots-tag": "noindex",
  })) assert.equal(shown.headers.get(header), value, header);
  // Taken back: the next look is refused, and nothing is remembered here.
  host.convex.open.delete(name);
  assert.equal((await fetch(address)).status, 404);
  host.convex.open.add(name);
  host.convex.answer = 500;
  const failed = await fetch(address);
  assert.deepEqual([failed.status, failed.headers.get("cache-control")], [503, "no-store"]);
  host.convex.answer = undefined;

  // No other method, no other spelling, no list. A name that is not here costs Convex nothing.
  for (const method of ["HEAD", "POST", "PUT", "DELETE", "OPTIONS"]) assert.equal((await fetch(address, { method })).status, 405, method);
  host.convex.asked = 0;
  for (const path of [`/v1/chat-picture/${newMediaKey()}.jpg`, "/v1/chat-picture/", "/v1/chat-picture/x.jpg", `/v1/chat-picture/${name}`, `/v1/chat-picture/${name}.png`, `/v1/chat-picture/${name}.jpg/x`,
    `/v1/chat-picture/${name}.jpg?size=big`, `/v1/chat-picture/../chat/${name}.jpg`, `/chat/${name}`, `/chat/${newMediaKey()}`, "/chat/", "/chat"]) {
    const wrong = await fetch(host.url + path);
    assert.deepEqual([wrong.status, wrong.headers.get("cache-control")], [404, "no-store"], path);
    await wrong.body?.cancel();
  }
  assert.equal(host.convex.asked, 0);

  // Only Convex stores one, and only a small JPEG without camera notes.
  assert.equal((await fetch(`${host.url}/files/chat/${newMediaKey()}`, { method: "PUT", body: photo, headers: { "content-type": "image/jpeg" } })).status, 403);
  const notes = new Uint8Array(await (await jpeg(10, 10)).withExif({ IFD0: { Make: "A phone" } }).toBuffer());
  for (const wrong of [notes, new Uint8Array(await (await jpeg(1025, 10)).toBuffer()), await picture(10, 10, "png"), new TextEncoder().encode("<script>")]) {
    await assert.rejects(storeChatFile(newMediaKey(), new Uint8Array(wrong)), /MEDIA_NOT_STORED: 422/);
  }
  await assert.rejects(storeChatFile("x", photo), /MEDIA_NOT_STORED: 400/);
  await assert.rejects(storeChatFile(newMediaKey(), new Uint8Array(1024 * 1024 + 1)), /MEDIA_NOT_STORED: 413/);

  await deleteMedia([`chat/${name}`]);
  assert.ok(!(await host.names()).includes(`chat/${name}`));
  assert.equal((await fetch(address)).status, 404);
});

test("every screen gets the start page, and a missing file is never one", async () => {
  for (const path of ["/staff", "/customer/join?code=1", "/staff/settings/line", "/nothing/here"]) {
    const page = await fetch(host.url + path);
    assert.deepEqual([page.status, page.headers.get("cache-control"), page.headers.get("x-content-type-options"), await page.text()],
      [200, "public, max-age=0, must-revalidate", "nosniff", "start page for /"], path);
  }
  // A browser with an older start page asks for code that is gone. It must not keep a wrong answer.
  for (const path of ["/assets/index-old.js", "/assets/x", "/robots.txt", "/files", "/files/x"]) {
    const gone = await fetch(host.url + path);
    assert.deepEqual([gone.status, gone.headers.get("cache-control")], [404, "no-store"], path);
  }
  assert.equal((await fetch(`${host.url}/staff`, { method: "POST" })).status, 405);
});

test("grants and addresses read back what was signed", async () => {
  const key = newMediaKey(), grant = { key, size: 12, type: "image/png", until: 2_000 };
  const text = await makeGrant(MEDIA_SECRET, grant);
  assert.deepEqual(await readGrant(MEDIA_SECRET, text, 1_999_000), grant);
  assert.equal(await readGrant(MEDIA_SECRET, text, 2_000_000), null);
  for (const wrong of [null, "", ".", "a.b", `${text}.x`.slice(3)]) assert.equal(await readGrant(MEDIA_SECRET, wrong, 0), null);
  const address = await mediaAddress(MEDIA_SECRET, viewer, key);
  assert.deepEqual(await readMediaAddress(MEDIA_SECRET, address), { ...viewer, key, size: "file" });
  assert.deepEqual(await readMediaAddress(MEDIA_SECRET, smallAddress(address)), { ...viewer, key, size: "small" });
  assert.equal(smallAddress(`https://files.example${address}`), `https://files.example${address.replace(/file$/, "small")}`);
  for (const other of ["blob:https://x/1", "https://example.com/photo.png", "/m/x/file"]) assert.equal(smallAddress(other), other);
});

test("the Worker stays small", () => assert.ok(host.size < 40_000, `${host.size} bytes`));
