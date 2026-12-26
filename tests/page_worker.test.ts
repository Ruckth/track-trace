// The page Worker is the only door to the files of Ticket pages. These checks
// run it in Cloudflare's own engine and talk to it with the code Convex uses.
import assert from "node:assert/strict";
import test, { after, before } from "node:test";
import { deletePageFiles, pageAddress, pageFilesHost, pageFolder, pageFrames, readPageFile, sendWork, storePageFile, takeWork } from "../convex/domain/page_files";
import { makePass, PASS_SECONDS, readPass } from "../shared/page-pass";
import { checkRequest, SIGNED_HEADERS, signRequest } from "../shared/signing";
import { PAGE_SOURCE, sha256Hex, SPOT_STYLE, TEMPLATE_SANDBOX } from "../shared/ticket-pages";
import { newKey, SECRET, startPageWorker } from "./page-worker-host";

let host: Awaited<ReturnType<typeof startPageWorker>>;
before(async () => { host = await startPageWorker({ rememberSeconds: 1 }); });
after(() => host.stop());

const APP = "https://tickets.example";
const folder = pageFolder("page1", "a".repeat(64)), other = pageFolder("page2", "b".repeat(64));
/** A page our own code drew, unless the test says an agent sent it. */
const drawn = (frames: string[] = [], where = folder) => ({ folder: where, entry: "index.html", drawn: true, frames });
const html = "<!doctype html><h1>ทดสอบ</h1>", picture = new Uint8Array([1, 2, 3, 4]);
async function store(path: string, content: string | Uint8Array<ArrayBuffer>, contentType: string, where = folder) {
  const bytes = typeof content === "string" ? new TextEncoder().encode(content) : content;
  await storePageFile(where, { path, contentType, sha256: await sha256Hex(bytes), bytes: new Blob([bytes]) });
}
const storePage = () => Promise.all([
  store("index.html", html, "text/html; charset=utf-8"), store("0123456789abcdef.avif", picture, "image/avif"), store("รูป 1.avif", picture, "image/avif"),
  store("index.html", "another page", "text/html; charset=utf-8", other),
]);
const file = (address: string, path: string) => address.replace(/index\.html$/, path);
const status = async (address: string, init?: RequestInit) => (await fetch(address, init)).status;

test("a stored page opens at once, and only the app may frame it", async () => {
  await storePage();
  host.convex.asked = 0;
  const address = await pageAddress(newKey(), drawn([APP]));
  const page = await fetch(address);
  assert.equal(page.status, 200);
  assert.equal(await page.text(), html);
  assert.equal(page.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(page.headers.get("cache-control"), "no-store");
  const policy = page.headers.get("content-security-policy")!;
  assert.equal(policy.split("; ")[0], `sandbox ${TEMPLATE_SANDBOX}`);
  assert.match(policy, /frame-ancestors https:\/\/tickets\.example$/);
  // Its own files load, and nothing else from the same host.
  assert.ok(policy.includes(`img-src data: blob: ${address.replace(/index\.html$/, "")};`));
  assert.equal(page.headers.get("x-frame-options"), null);

  for (const path of ["0123456789abcdef.avif", encodeURIComponent("รูป 1.avif")]) {
    const image = await fetch(file(address, path));
    assert.deepEqual([image.status, image.headers.get("content-type"), image.headers.get("cache-control")], [200, "image/avif", "private, max-age=3600, immutable"]);
    assert.deepEqual(new Uint8Array(await image.arrayBuffer()), picture);
    assert.equal(await status(file(address, path), { headers: { "if-none-match": image.headers.get("etag")! } }), 304);
  }
  assert.equal(host.convex.asked, 0, "a fresh pass needs no question");
});

test("no path leaves the page's own folder", async () => {
  await storePage();
  await store(PAGE_SOURCE, "{}", "application/json; charset=utf-8");
  const address = await pageAddress(newKey(), drawn());
  const base = new URL(address), start = base.pathname.replace(/index\.html$/, "");
  for (const path of [`../../${other}/index.html`, "..%2f..%2fpage2%2fbbbbbbbbbbbbbbbb%2findex.html", "%2e%2e/%2e%2e/page2/bbbbbbbbbbbbbbbb/index.html", ".source/page.json", "%2Esource/page.json", "nothing.html", "nothing/", "a%00.html", "%E0%A4%A.html", "a//b.html", "a%5Cb.html"]) {
    // Built by hand: `fetch` would tidy the dots away before sending.
    assert.equal(await rawStatus(base, start + path), 404, path);
  }
});
async function rawStatus(base: URL, path: string) {
  const { request } = await import("node:http");
  return await new Promise<number>((resolve, reject) => request({ host: base.hostname, port: base.port, path }, response => { response.resume(); resolve(response.statusCode!); }).on("error", reject).end());
}

test("a changed or moved pass opens nothing", async () => {
  await storePage();
  const key = newKey(), segment = await makePass(SECRET, key, { folder, until: Math.floor(Date.now() / 1000) + 60, frames: [], drawn: true });
  const open = (value: string) => status(`${host.url}/p/${value}/index.html`);
  assert.equal(await open(segment), 200);
  const [, text, signature] = segment.split(".");
  const forged = Buffer.from(JSON.stringify([other, 9_999_999_999, [], true])).toString("base64url");
  for (const value of [
    `${key}.${forged}.${signature}`, `${newKey()}.${text}.${signature}`, `${key}.${text}.${"A".repeat(43)}`, `${key}.${text}`, `${key}.${text}.`, "short", "",
    // Made with another secret.
    await makePass("another-secret-of-the-right-length-0123", key, { folder, until: 9_999_999_999, frames: [], drawn: true }),
  ]) assert.equal(await open(value), 404, value);
  // A request signature is not a pass.
  const request = await signRequest(SECRET, { method: "GET", path: `/p/${key}` });
  assert.equal(await open(`${key}.${text}.${request[SIGNED_HEADERS.signature]}`), 404);
});

test("after the pass Convex is asked: for its files once per minute, for the page every time", async () => {
  await storePage();
  const key = newKey(), address = await pageAddress(key, drawn([APP]), undefined, -1);
  assert.equal(await status(address), 404, "Convex does not know it");

  const known = newKey(), late = await pageAddress(known, drawn([APP]), undefined, -1);
  host.convex.views.set(known, drawn([APP]));
  host.convex.asked = 0;
  for (let i = 0; i < 5; i++) assert.equal(await status(file(late, "0123456789abcdef.avif")), 200);
  assert.equal(host.convex.asked, 1);
  assert.match((await fetch(late)).headers.get("content-security-policy")!, /frame-ancestors https:\/\/tickets\.example$/);

  assert.equal(host.convex.asked, 2, "the page itself asks again");

  // Taken back: the page is gone at once, and its files with it.
  host.convex.views.delete(known);
  assert.equal(await status(late), 404);
  assert.equal(await status(file(late, "0123456789abcdef.avif")), 404);

  // Somebody who asks for a file only gets it for at most the remembered time.
  const other = newKey(), picture = `${host.url}/p/${other}/0123456789abcdef.avif`;
  host.convex.views.set(other, drawn());
  assert.equal(await status(picture), 200);
  host.convex.views.delete(other);
  await new Promise(resolve => setTimeout(resolve, 1_100));
  assert.equal(await status(picture), 404);
  assert.equal(host.convex.unsigned, 0);
});

test("a link page has no pass, is asked from the start and is never framed", async () => {
  await storePage();
  const key = newKey();
  host.convex.asked = 0;
  assert.equal(await status(`${host.url}/p/${newKey()}/index.html`), 404);
  host.convex.views.set(key, drawn());
  const page = await fetch(`${host.url}/p/${key}/index.html`);
  assert.equal(page.status, 200);
  assert.equal(page.headers.get("x-frame-options"), "DENY");
  assert.match(page.headers.get("content-security-policy")!, /frame-ancestors 'none'$/);
  assert.equal(host.convex.asked, 2);
});

test("a page from an agent opens at its first file, keeps its folders and is locked tighter", async () => {
  await Promise.all([store("reports/summary.html", html, "text/html; charset=utf-8"), store("docs/index.html", "<p>docs", "text/html; charset=utf-8"), store("site.css", "p{}", "text/css; charset=utf-8")]);
  const view = { folder, entry: "reports/summary.html", drawn: false, frames: [] as string[] }, key = newKey(), base = `${host.url}/p/${key}`;
  host.convex.views.set(key, view);
  for (const address of [base, `${base}/`]) {
    const first = await fetch(address, { redirect: "manual" });
    assert.deepEqual([first.status, first.headers.get("location"), first.headers.get("cache-control")], [302, `/p/${key}/reports/summary.html`, "no-store"]);
  }
  const page = await fetch(base);
  assert.equal(await page.text(), html, "nothing is added for somebody with the link");
  assert.equal(page.headers.get("content-security-policy")!.split("; ")[0], "sandbox allow-scripts");
  assert.equal(await (await fetch(`${base}/docs/`)).text(), "<p>docs");
  assert.equal(await status(`${base}/docs`), 404);
  assert.equal((await fetch(`${base}/site.css`)).headers.get("content-type"), "text/css; charset=utf-8");

  // Staff see it in the app, where a step points at a place in it.
  const staff = await pageAddress(newKey(), { ...view, frames: [APP] }, "docs/index.html"), shown = await fetch(staff);
  assert.match(staff, /\/docs\/index\.html$/);
  assert.equal(await shown.text(), `<p>docs${SPOT_STYLE}`);
  assert.equal(shown.headers.get("content-security-policy")!.split("; ")[0], "sandbox allow-scripts");
  assert.equal(await (await fetch(staff.replace("docs/index.html", "site.css"))).text(), "p{}");
  assert.equal(await status(staff.replace(/docs\/index\.html$/, "")), 404, "without a file the pass is not enough");
});

test("only Convex reads a source or a picture on its way", async () => {
  await store(PAGE_SOURCE, '{"content":"x"}', "application/json; charset=utf-8");
  assert.equal(new TextDecoder().decode((await readPageFile(folder, PAGE_SOURCE))!), '{"content":"x"}');
  assert.equal(await readPageFile(pageFolder("nobody", "c".repeat(64)), PAGE_SOURCE), null);
  assert.equal(await status(`${host.url}/files/${folder}/${PAGE_SOURCE}`), 403);
  const name = await sendWork(picture.buffer);
  assert.match(name, /^[0-9a-f]{32}$/);
  assert.equal(await status(`${host.url}/files/work/${name}`), 403);
  assert.equal(await status(`${host.url}/p/${newKey()}/../../work/${name}`), 404);
  assert.deepEqual(new Uint8Array(await takeWork(name)), picture);
  await assert.rejects(takeWork(name), /PAGE_PUBLISH_UNKNOWN/, "it can be taken once");
  await deletePageFiles(folder, [PAGE_SOURCE]);
  assert.equal(await readPageFile(folder, PAGE_SOURCE), null);
});

test("when Convex does not answer the page stays closed, and opens again later", async () => {
  await storePage();
  const key = newKey();
  host.convex.views.set(key, drawn());
  for (const answer of [500, 403, 302]) {
    host.convex.answer = answer;
    const page = await fetch(`${host.url}/p/${key}/index.html`);
    assert.deepEqual([page.status, page.headers.get("retry-after")], [503, "2"], String(answer));
  }
  host.convex.answer = undefined;
  assert.equal(await status(`${host.url}/p/${key}/index.html`), 200);
});

test("an answer that names a strange folder opens nothing", async () => {
  const key = newKey();
  host.convex.views.set(key, drawn([], "backups"));
  assert.equal(await status(`${host.url}/p/${key}/index.html`), 404);
});

test("only a request signed now with our secret can write", async () => {
  const path = `/files/${folder}/x.html`, body = "x", sha256 = await sha256Hex(new TextEncoder().encode(body)), type = "text/html; charset=utf-8";
  const put = async (headers: Record<string, string>, content: string = body, where = path) => await status(`${host.url}${where}`, { method: "PUT", body: content, headers: { "content-type": type, ...headers } });
  const signed = (change: Partial<Parameters<typeof signRequest>[1]> = {}, now?: number, secret = SECRET) => signRequest(secret, { method: "PUT", path, sha256, type, ...change }, now);
  assert.equal(await put({}), 403);
  assert.equal(await put(await signed({}, undefined, "another-secret-of-the-right-length-0123")), 403);
  assert.equal(await put(await signed({}, Date.now() - 61_000)), 403);
  assert.equal(await put(await signed({}, Date.now() + 61_000)), 403);
  assert.equal(await put(await signed({ path: `/files/${folder}/y.html` })), 403);
  assert.equal(await put(await signed({ method: "DELETE" })), 403);
  assert.equal(await put({ ...await signed(), "content-type": "text/javascript" }), 403);
  // Signed, but the content changed on the way.
  assert.equal(await put(await signed(), "y"), 422);
  assert.equal(await put(await signed()), 201);
  assert.equal(await put(await signed()), 201, "sending it again is fine");
  for (const where of ["/files/other/x.html", "/files/pages/p/short/x.html", `/files/${folder}/.source/other.json`, `/files/${folder}/`, "/files/work/x", `/files/work/${"a".repeat(32)}/x`]) {
    assert.equal(await put(await signed({ path: where }), body, where), 400, where);
  }
  // Reading a file by its name in the bucket takes our signature too.
  assert.equal(await status(`${host.url}${path}`), 403);
  assert.equal(await status(`${host.url}${path}`, { method: "POST" }), 405);
  assert.equal(await status(`${host.url}/`), 404);
  assert.equal(await status(`${host.url}/p/${newKey()}/index.html`, { method: "POST" }), 405);
});

test("deleted files are gone at the next request, and only the named ones", async () => {
  await storePage();
  const address = await pageAddress(newKey(), drawn()), kept = await pageAddress(newKey(), drawn([], other));
  await deletePageFiles(folder, ["index.html", "รูป 1.avif"]);
  assert.equal(await status(address), 404);
  assert.equal(await status(file(address, encodeURIComponent("รูป 1.avif"))), 404);
  assert.equal(await status(file(address, "0123456789abcdef.avif")), 200);
  assert.equal(await status(kept), 200);
  await deletePageFiles(folder, ["index.html"]);
  await assert.rejects(deletePageFiles(folder, [`../../page2/${other.split("/")[2]}/index.html`]), /PAGE_FILES_NOT_DELETED: 400/);
  assert.equal(await status(kept), 200);
});

test("a refused upload is an error for the caller", async () => {
  await assert.rejects(storePageFile(folder, { path: "x.html", contentType: "text/html", sha256: "0".repeat(64), bytes: new Blob(["x"]) }), /PAGE_FILE_NOT_STORED: 422/);
});

test("without settings nothing is sent", async () => {
  const saved = { url: process.env.PAGE_FILES_URL, secret: process.env.PAGE_FILES_SECRET };
  try {
    delete process.env.PAGE_FILES_SECRET;
    assert.equal(pageFilesHost(), null);
    await assert.rejects(pageAddress(newKey(), drawn()), /PAGE_HOST_NOT_CONFIGURED/);
    process.env.PAGE_FILES_SECRET = "short";
    await assert.rejects(pageAddress(newKey(), drawn()), /PAGE_HOST_NOT_CONFIGURED/);
  } finally { process.env.PAGE_FILES_URL = saved.url; process.env.PAGE_FILES_SECRET = saved.secret; }
  await assert.rejects(pageAddress(newKey(), drawn([], "backups")), /PAGE_FOLDER_INVALID/);
});

test("passes and signatures read back what was signed", async () => {
  const key = newKey(), pass = { folder, until: 1_800_000_000, frames: [APP, "http://localhost:5173"], drawn: false };
  assert.deepEqual(await readPass(SECRET, await makePass(SECRET, key, pass)), { key, pass });
  assert.deepEqual(await readPass(SECRET, key), { key });
  assert.equal(PASS_SECONDS, 60);
  const path = "/v1/page-views/x", request = new Request(`https://convex.example${path}`, { headers: await signRequest(SECRET, { method: "GET", path }, 1_000_000) });
  assert.ok(await checkRequest(SECRET, request, 1_050_000));
  assert.equal(await checkRequest(SECRET, request, 1_070_000), null);
  process.env.TICKET_APP_ORIGINS = ` ${APP}/ , http://localhost:5173`;
  assert.deepEqual(pageFrames(), pass.frames);
  delete process.env.TICKET_APP_ORIGINS;
});

test("the Worker stays small", () => assert.ok(host.size < 30_000, `${host.size} bytes`));

test("a file is sent again when Cloudflare stumbles, and not when it refuses", async () => {
  const real = globalThis.fetch;
  let tries = 0;
  const stumble = (statuses: number[]) => { tries = 0; globalThis.fetch = (async (...args: Parameters<typeof fetch>) => { const status = statuses[tries++]; return status ? new Response(null, { status }) : await real(...args); }) as typeof fetch; };
  try {
    stumble([500, 429]);
    await store("again.avif", picture, "image/avif");
    assert.equal(tries, 3);
    stumble([503, 503, 503, 503]);
    await assert.rejects(store("again.avif", picture, "image/avif"), /PAGE_FILE_NOT_STORED: 503/);
    assert.equal(tries, 3);
    stumble([403]);
    await assert.rejects(store("again.avif", picture, "image/avif"), /PAGE_FILE_NOT_STORED: 403/);
    assert.equal(tries, 1);
  } finally { globalThis.fetch = real; }
});
