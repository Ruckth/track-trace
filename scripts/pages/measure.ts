/**
 * How fast a page Worker answers from this computer. It stores the sample Result,
 * reads it many times and removes it. Sample data only.
 *   PAGE_FILES_URL=… PAGE_FILES_SECRET=… pnpm exec tsx --tsconfig tsconfig.test.json scripts/pages/measure.ts
 */
import { request } from "node:https";
import { chromium } from "playwright";
import { deletePageFiles, pageAddress, pageFolder, storePageFile } from "../../convex/domain/page_files";
import { sha256Hex } from "../../shared/ticket-pages";
import { readTemplatePage } from "../ticket/page-template";

const newKey = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
const middle = (values: number[], part = 0.5) => Math.round([...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * part))]);
const show = (name: string, values: number[]) => console.log(`${name.padEnd(46)} middle ${String(middle(values)).padStart(5)} ms   slowest of ten ${String(middle(values, 0.9)).padStart(5)} ms   (${values.length})`);

/** One request on a connection of its own: until connected, first byte and last byte. */
const get = (url: string) => new Promise<{ connect: number; first: number; all: number; status: number; ray: string }>((resolve, reject) => {
  const start = performance.now();
  let connect = 0;
  const outgoing = request(url, { agent: false }, response => {
    const first = performance.now() - start;
    response.resume();
    response.on("end", () => resolve({ connect, first, all: performance.now() - start, status: response.statusCode!, ray: String(response.headers["cf-ray"] ?? "") }));
  });
  outgoing.on("socket", socket => socket.once("secureConnect", () => { connect = performance.now() - start; }));
  outgoing.on("error", reject).end();
});

async function main() {
  const { html, pictures } = await readTemplatePage("scripts/ticket/examples/result/result.json");
  const page = new TextEncoder().encode(html), folder = pageFolder("speed", await sha256Hex(page));
  const files = [{ path: "index.html", contentType: "text/html; charset=utf-8", bytes: new Blob([page]) }, ...pictures.map(picture => ({ path: picture.file, contentType: picture.type, bytes: new Blob([picture.bytes]) }))];
  const upload: number[] = [], shown = (frames: string[]) => ({ folder, entry: "index.html", drawn: true, frames });
  await Promise.all(files.map(async file => {
    const sha256 = await sha256Hex(await file.bytes.arrayBuffer()), start = performance.now();
    await storePageFile(folder, { ...file, sha256 });
    upload.push(performance.now() - start);
  }));
  show("Store one file", upload);
  try {
    const address = await pageAddress(newKey(), shown(["http://localhost"]), undefined, 600), first: Record<string, number[]> = { none: [], page: [], picture: [] }, all: number[] = [], connect: number[] = [];
    let place = "";
    for (let round = 0; round < 25; round++) {
      // A changed signature is refused by the Worker without touching R2.
      const [none, whole, picture] = await Promise.all([
        get(address.replace(/\.[^.]{43}\/index\.html$/, `.${"A".repeat(43)}/index.html`)), get(address), get(address.replace("index.html", pictures[round % pictures.length].file)),
      ]);
      if (none.status !== 404 || whole.status !== 200 || picture.status !== 200) throw new Error(`Unexpected answers ${none.status} ${whole.status} ${picture.status}`);
      place = whole.ray.split("-")[1] ?? "";
      connect.push(none.connect, whole.connect, picture.connect);
      first.none.push(none.first - none.connect); first.page.push(whole.first - whole.connect); first.picture.push(picture.first - picture.connect);
      all.push(whole.all);
    }
    console.log(`Cloudflare place: ${place}`);
    show("Connect", connect);
    show("Worker only, first byte after connecting", first.none);
    show("Page from R2, first byte after connecting", first.page);
    show("Picture from R2, first byte after connecting", first.picture);
    show("R2's own part (page minus Worker only)", first.page.map((value, index) => value - first.none[index]));
    show("Whole page file with a new connection", all);

    const browser = await chromium.launch();
    const words: number[] = [], seen: number[] = [], next: number[] = [];
    for (let round = 0; round < 7; round++) {
      const view = await browser.newPage({ viewport: { width: 390, height: 844 } });
      const start = performance.now();
      await view.goto(await pageAddress(newKey(), shown([]), undefined, 600), { waitUntil: "commit" });
      await view.locator("h1").waitFor(); words.push(performance.now() - start);
      await view.locator(".lay.on img").evaluate((image: HTMLImageElement) => image.decode()); seen.push(performance.now() - start);
      const click = performance.now();
      await view.getByRole("button", { name: /^Step 5:/ }).click();
      await view.waitForFunction(() => { const image = document.querySelector<HTMLImageElement>(".lay.on img"); return image?.complete && image.naturalWidth > 0; });
      next.push(performance.now() - click);
      await view.close();
    }
    await browser.close();
    show("Browser: first words", words);
    show("Browser: first picture", seen);
    show("Browser: jump to a picture not loaded yet", next);
  } finally { await deletePageFiles(folder, files.map(file => file.path)); }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
