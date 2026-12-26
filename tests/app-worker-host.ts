// The app Worker in Cloudflare's own engine on this computer, with an empty
// bucket and a stand-in for Convex.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { build } from "esbuild";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import { checkRequest } from "../shared/signing";

export const MEDIA_SECRET = "test-only-media-files-secret-0123456789";

export async function startAppWorker({ rememberSeconds = 60 } = {}) {
  const bundle = await build({ entryPoints: [new URL("../workers/app/worker.ts", import.meta.url).pathname], bundle: true, format: "esm", write: false, target: "es2022", minify: true });
  /** `{session}/{ticket}` Convex says yes to. */
  const readers = new Set<string>();
  /** What Convex says about a LINE screenshot, when the right sign-in comes along. */
  const line = new Map<string, { status: number; body: object }>();
  /** Pictures for LINE groups that Convex says are open, by name. */
  const open = new Set<string>();
  const convex = { readers, line, open, asked: 0, unsigned: 0, answer: undefined as number | undefined };
  const server = createServer(async (request, response) => {
    convex.asked++;
    const headers = new Headers(Object.entries(request.headers).flatMap<[string, string]>(([name, value]) => typeof value === "string" ? [[name, value]] : []));
    if (!await checkRequest(MEDIA_SECRET, new Request(`http://convex.test${request.url}`, { headers }))) { convex.unsigned++; response.writeHead(403).end(); return; }
    if (convex.answer) { response.writeHead(convex.answer, convex.answer === 302 ? { location: "https://example.com/" } : {}).end(); return; }
    const shown = /^\/v1\/line-capture\/media\/([^?]+)/.exec(request.url!)?.[1];
    if (shown) {
      const { status, body } = headers.get("authorization") === "Bearer staff" ? line.get(`${shown}${new URL(request.url!, "http://convex.test").search}`) ?? { status: 404, body: { ok: false, code: "MEDIA_UNAVAILABLE" } } : { status: 401, body: { ok: false, code: "SESSION_EXPIRED" } };
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      return;
    }
    const chosen = /^\/v1\/chat-pictures\/(.+)$/.exec(request.url!)?.[1];
    response.writeHead((chosen ? open.has(chosen) : readers.has(request.url!.replace("/v1/media-views/", ""))) ? 200 : 404).end();
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const worker = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: bundle.outputFiles[0].text, compatibilityDate: "2026-12-01", host: "127.0.0.1", port: 0, r2Buckets: ["MEDIA"],
    serviceBindings: { ASSETS: request => new Response(`start page for ${new URL(request.url).pathname}`, { headers: { "content-type": "text/html", "cache-control": "public, max-age=0, must-revalidate" } }) as never },
    bindings: { MEDIA_FILES_SECRET: MEDIA_SECRET, CONVEX_SITE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, REMEMBER_SECONDS: String(rememberSeconds) },
  }));
  const url = (await worker.ready).origin;
  const bucket = await worker.getR2Bucket("MEDIA");
  return {
    url, convex, bucket, size: bundle.outputFiles[0].contents.length,
    names: async () => (await bucket.list()).objects.map(object => object.key).sort(),
    stop: async () => { await worker.dispose(); server.closeAllConnections(); server.close(); },
  };
}

export const newMediaKey = () => Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex");
