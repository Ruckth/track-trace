/**
 * A stand-in for the page Worker: it checks every signature and keeps what Convex sends.
 * tests/page_worker.test.ts runs the real Worker.
 */
import { vi } from "vitest";
import { pageViewPath, readPass } from "../../shared/page-pass";
import { checkRequest, signRequest } from "../../shared/signing";
import { sha256Hex } from "../../shared/ticket-pages";

export const WORKER = "http://127.0.0.1:8788", SECRET = "test-only-page-files-secret-0123456789";

export const pageWorker = {
  /** What it holds, by name: `pages/{page}/{version}/{path}` or `work/{name}`. */
  bucket: new Map<string, { bytes: Uint8Array<ArrayBuffer>; type: string }>(),
  /** Every name it was given to store, in order. */
  puts: [] as string[],
  /** Answers a request with a status, as a broken Worker would. */
  refuse: (_path: string, _method: string): number | undefined => undefined,
  /** The names under one folder, without the folder. */
  names: (folder: string) => [...pageWorker.bucket.keys()].filter(name => name.startsWith(`${folder}/`)).map(name => name.slice(folder.length + 1)).sort(),
  text: (name: string) => new TextDecoder().decode(pageWorker.bucket.get(name)!.bytes),
  working: () => { pageWorker.refuse = () => undefined; },
};

/** Call in `beforeEach`; undo with `vi.unstubAllEnvs` and `vi.unstubAllGlobals`. */
export function installPageWorker() {
  pageWorker.bucket.clear(); pageWorker.puts.length = 0; pageWorker.working();
  vi.stubEnv("PAGE_FILES_URL", WORKER);
  vi.stubEnv("PAGE_FILES_SECRET", SECRET);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const request = new Request(url, init);
    if (!url.startsWith(`${WORKER}/files/pages/`) && !url.startsWith(`${WORKER}/files/work/`) && url !== `${WORKER}/files/work`) throw new Error(`unexpected request: ${url}`);
    const signed = await checkRequest(SECRET, request);
    const body = new Uint8Array(await request.arrayBuffer());
    if (!signed || request.method !== "GET" && await sha256Hex(body) !== signed.sha256) return new Response(null, { status: 403 });
    const { pathname } = new URL(url), status = pageWorker.refuse(pathname, request.method);
    if (status) return new Response(null, { status });
    const name = pathname.slice("/files/".length).split("/").map(decodeURIComponent).join("/");
    if (request.method === "PUT") {
      pageWorker.puts.push(name);
      pageWorker.bucket.set(name, { bytes: body, type: request.headers.get("content-type")! });
      return new Response(null, { status: 201 });
    }
    if (request.method === "GET") {
      const file = pageWorker.bucket.get(name);
      return file ? new Response(file.bytes) : new Response(null, { status: 404 });
    }
    for (const path of JSON.parse(new TextDecoder().decode(body)) as string[]) pageWorker.bucket.delete(`${name}/${path}`);
    return new Response(null, { status: 204 });
  });
}

/** The key inside a page address. It stays while the pass after it changes. */
export const pageKey = (url: string) => new URL(url).pathname.split("/")[2].split(".")[0];
export const passOf = async (url: string) => (await readPass(SECRET, new URL(url).pathname.split("/")[2]))?.pass;

/** The Worker's own question about an address. */
export async function askPageView(t: { raw: { fetch(path: string, init: RequestInit): Promise<Response> } }, url: string, secret = SECRET) {
  const path = pageViewPath(pageKey(url));
  return await t.raw.fetch(path, { headers: await signRequest(secret, { method: "GET", path }) });
}
