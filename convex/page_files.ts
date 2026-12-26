import { v } from "convex/values";
import { internal } from "./_generated/api";
import { PAGE_SOURCE, sha256Hex } from "../shared/ticket-pages";
import { deletePageFiles, pageAddress, pageFilesHost, pageFolder, readPageFile, sendWork, storePageFile, takeWork } from "./domain/page_files";
import { internalJobAction } from "./functions";

/** Removes the files of a page that ended. Started only by the gated `pages:reclaim`, which starts it again if it fails. */
export const clear = internalJobAction({
  name: "page_files:clear", args: { pageId: v.id("ticketPages") },
  handler: async (ctx, { pageId }) => {
    const page = await ctx.runQuery(internal.pages.clearable, { pageId });
    if (!page) return;
    await deletePageFiles(page.folder, page.paths);
    await ctx.runMutation(internal.pages.cleared, { pageId });
  },
});

/**
 * Tells a deployment's owner whether Convex and the page Worker work together:
 * the same secret, a bucket, and a Worker that asks this deployment. It stores
 * one small sample file and removes it again.
 *   pnpm convex:local run page_files:check
 */
export const check = internalJobAction({
  name: "page_files:check", args: {},
  handler: async (): Promise<{ ok: boolean; result: Record<string, string> }> => {
    if (!pageFilesHost()) return { ok: false, result: { settings: "PAGE_FILES_URL or PAGE_FILES_SECRET is missing" } };
    const text = `<!doctype html><title>Sample</title><p>${crypto.randomUUID()}</p>`, bytes = new TextEncoder().encode(text);
    const sha256 = await sha256Hex(bytes), folder = pageFolder("check", sha256), file = "index.html";
    const view = { folder, entry: file, drawn: false, frames: [] };
    const key = (await sha256Hex(crypto.getRandomValues(new Uint8Array(32)))).slice(0, 43);
    const result: Record<string, string> = {};
    const step = async (name: string, expected: number, run: () => Promise<Response | void>) => {
      try {
        const response = await run();
        const right = !response || response.status === expected && (expected !== 200 || await response.text() === text);
        result[name] = right ? "ok" : `answered ${response.status} instead of ${expected}`;
      } catch (error) { result[name] = error instanceof Error ? error.message : "failed"; }
    };
    await step("store", 201, () => storePageFile(folder, { path: file, sha256, contentType: "text/html; charset=utf-8", bytes: new Blob([bytes]) }));
    await step("open with a pass", 200, async () => fetch(await pageAddress(key, view)));
    // No page has this key, so after the pass this deployment says no.
    await step("closed when Convex says no", 404, async () => fetch(await pageAddress(key, view, file, -1)));
    await step("source is closed", 404, async () => {
      await storePageFile(folder, { path: PAGE_SOURCE, sha256, contentType: "application/json; charset=utf-8", bytes: new Blob([bytes]) });
      return fetch(await pageAddress(key, view, PAGE_SOURCE));
    });
    await step("read the source back", 200, async () => new Response(await readPageFile(folder, PAGE_SOURCE)));
    await step("a picture on its way", 200, async () => new Response(await takeWork(await sendWork(bytes.buffer))));
    await step("delete", 204, () => deletePageFiles(folder, [file, PAGE_SOURCE]));
    await step("gone", 404, async () => fetch(await pageAddress(key, view)));
    return { ok: Object.values(result).every(value => value === "ok"), result };
  },
});
