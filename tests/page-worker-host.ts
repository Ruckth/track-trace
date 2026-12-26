// The page Worker in Cloudflare's own engine on this computer, with an empty
// bucket and a stand-in for Convex. Shared by the unit and the browser checks.
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { build } from "esbuild";
import { convertV4MiniflareOptions, Miniflare } from "miniflare";
import type { PageView } from "../shared/page-pass";
import { checkRequest } from "../shared/signing";

export const SECRET = "test-only-page-files-secret-0123456789";

export async function startPageWorker({ rememberSeconds = 60 } = {}) {
  const bundle = await build({ entryPoints: [new URL("../workers/pages/worker.ts", import.meta.url).pathname], bundle: true, format: "esm", write: false, target: "es2022" });
  /** What Convex would say about an address. */
  const views = new Map<string, PageView>();
  const convex = { views, asked: 0, unsigned: 0, answer: undefined as number | undefined };
  const server = createServer(async (request, response) => {
    convex.asked++;
    const headers = new Headers(Object.entries(request.headers).flatMap<[string, string]>(([name, value]) => typeof value === "string" ? [[name, value]] : []));
    if (!await checkRequest(SECRET, new Request(`http://convex.test${request.url}`, { headers }))) { convex.unsigned++; response.writeHead(403).end(); return; }
    if (convex.answer) { response.writeHead(convex.answer, convex.answer === 302 ? { location: "https://example.com/" } : {}).end(); return; }
    const view = views.get(request.url!.replace("/v1/page-views/", ""));
    response.writeHead(view ? 200 : 404, { "content-type": "application/json" }).end(JSON.stringify(view ?? {}));
  });
  await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
  const worker = new Miniflare(convertV4MiniflareOptions({
    modules: true, script: bundle.outputFiles[0].text, compatibilityDate: "2026-12-01", host: "127.0.0.1", port: 0, r2Buckets: ["PAGES"],
    bindings: { PAGE_FILES_SECRET: SECRET, CONVEX_SITE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, REMEMBER_SECONDS: String(rememberSeconds) },
  }));
  const url = (await worker.ready).origin;
  // convex/domain/page_files.ts reads the same settings a deployment has.
  Object.assign(process.env, { PAGE_FILES_URL: url, PAGE_FILES_SECRET: SECRET });
  return { url, convex, size: bundle.outputFiles[0].contents.length, stop: async () => { await worker.dispose(); server.closeAllConnections(); server.close(); } };
}

/** An address key nobody else has. */
export const newKey = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
