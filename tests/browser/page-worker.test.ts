// A template page served by the page Worker, the way a reader gets it: in the
// app's locked frame, with its pictures from the bucket, in every engine.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test as nodeTest } from "node:test";
import { chromium, firefox, webkit } from "playwright";
import { deletePageFiles, pageAddress, pageFolder, storePageFile } from "../../convex/domain/page_files";
import { capture } from "../../scripts/browser-evidence";
import { readTemplatePage } from "../../scripts/ticket/page-template";
import { sha256Hex } from "../../shared/ticket-pages";
import { newKey, startPageWorker } from "../page-worker-host";

const test = (name: string, run: () => Promise<void>) => nodeTest(`page worker: ${name}`, () => capture("page-worker", name, run));
const stops: (() => unknown)[] = [];
after(async () => { for (const stop of stops) await stop(); });

let ready: Promise<{ app: string; folder: string; paths: string[]; host: Awaited<ReturnType<typeof startPageWorker>> }> | undefined;
const setup = () => ready ??= (async () => {
  const host = await startPageWorker({ rememberSeconds: 1 });
  stops.push(host.stop);
  const { html, pictures } = await readTemplatePage(new URL("../../scripts/ticket/examples/result/result.json", import.meta.url).pathname);
  const page = new TextEncoder().encode(html), folder = pageFolder("sample", await sha256Hex(page));
  await storePageFile(folder, { path: "index.html", contentType: "text/html; charset=utf-8", sha256: await sha256Hex(page), bytes: new Blob([page]) });
  await Promise.all(pictures.map(async picture => storePageFile(folder, { path: picture.file, contentType: picture.type, sha256: await sha256Hex(picture.bytes), bytes: new Blob([picture.bytes]) })));
  // The app on another host, as in real life.
  const app = createServer((request, response) => {
    const address = decodeURIComponent(request.url!.slice(2));
    response.setHeader("content-type", "text/html").end(`<!doctype html><title>App</title><iframe title="Page" sandbox="allow-scripts" style="width:390px;height:800px;border:0" src="${address}"></iframe>`);
  });
  await new Promise<void>(resolve => app.listen(0, "127.0.0.1", resolve));
  stops.push(() => { app.closeAllConnections(); app.close(); });
  return { app: `http://127.0.0.1:${(app.address() as AddressInfo).port}`, folder, paths: ["index.html", ...pictures.map(picture => picture.file)], host };
})();

const view = (folder: string, frames: string[] = []) => ({ folder, entry: "index.html", drawn: true, frames });

for (const [engine, type] of Object.entries({ chromium, firefox, webkit })) test(`the page and all its pictures load in the frame (${engine})`, async () => {
  const { app, folder, host } = await setup();
  const browser = await type.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors: string[] = [];
    page.on("pageerror", error => errors.push(error.message));
    page.on("console", message => { if (message.type() === "error" && !/favicon/.test(message.text())) errors.push(message.text()); });
    await page.goto(`${app}/?${encodeURIComponent(await pageAddress(newKey(), view(folder, [app])))}`);
    const frame = page.frameLocator("iframe");
    // Every step shows its own picture from the bucket.
    for (let step = 1; step <= 5; step++) {
      await frame.getByRole("button", { name: new RegExp(`^Step ${step}:`) }).click();
      const image = frame.locator(".lay.on img");
      await image.evaluate((element: HTMLImageElement) => element.decode());
      assert.equal(await image.evaluate((element: HTMLImageElement) => element.naturalWidth), 780, `step ${step}`);
    }
    assert.deepEqual(errors, []);

    // A page anyone with the link may open is never shown inside another site.
    const key = newKey();
    host.convex.views.set(key, view(folder));
    await page.goto(`${host.url}/p/${key}/index.html`);
    await page.getByRole("heading", { name: "Deposits when booking" }).waitFor();
    await page.goto(`${app}/?${encodeURIComponent(`${host.url}/p/${key}/index.html`)}`);
    await page.waitForTimeout(700);
    // Firefox does not answer at all inside a refused frame.
    const shown = await Promise.race([
      page.frameLocator("iframe").getByRole("heading", { name: "Deposits when booking" }).count().catch(() => 0),
      new Promise<number>(resolve => setTimeout(() => resolve(0), 1_500)),
    ]);
    assert.equal(shown, 0);
  } finally { await browser.close(); }
});

test("a page taken back stops loading its next picture, and a deleted one is gone", async () => {
  const { app, folder, paths, host } = await setup();
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const key = newKey();
    host.convex.views.set(key, view(folder, [app]));
    await page.goto(`${app}/?${encodeURIComponent(await pageAddress(key, view(folder, [app]), undefined, -1))}`);
    const frame = page.frameLocator("iframe");
    await frame.locator(".cap .do").waitFor();
    host.convex.views.delete(key);
    await page.waitForTimeout(1_100);
    await frame.getByRole("button", { name: /^Step 4:/ }).click();
    await frame.getByRole("button", { name: "Tap to try again" }).waitFor();

    const open = await pageAddress(newKey(), view(folder, [app]));
    assert.equal((await fetch(open)).status, 200);
    await deletePageFiles(folder, paths);
    assert.equal((await fetch(open)).status, 404);
  } finally { await browser.close(); }
});
