// The app is served by the app Worker at Cloudflare. tests/app_worker.test.ts runs it.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
type Hosting = { name: string; workers_dev: boolean; r2_buckets: { bucket_name: string }[] };
const settings = (name: string) => ts.parseConfigFileTextToJson("wrangler.jsonc", read(`workers/${name}/wrangler.jsonc`)).config as Hosting & {
  assets?: { directory: string; binding: string; not_found_handling?: string; run_worker_first?: unknown }; env: { production: Hosting };
};

test("browsers keep the hashed build files, and nothing else for good", () => {
  const rules = read("public/_headers").split("\n").filter(line => line && !line.startsWith("#"));
  assert.deepEqual(rules, ["/*", "  X-Content-Type-Options: nosniff", "/sw.js", "  Cache-Control: no-cache", "/assets/*", "  Cache-Control: public, max-age=31536000, immutable"]);
});

test("a file that is gone reaches the Worker, which answers 404", () => {
  // `single-page-application` would answer with the start page, and the rule above would make browsers keep it as code.
  assert.deepEqual(settings("app").assets, { directory: "../../dist", binding: "ASSETS" });
});

test("the app serves the privacy notice in Thai and English, with the same parts", () => {
  const notices = [["th", "en"], ["en", "th"]].map(([language, other]) => {
    const page = read(`public/privacy/${language}.html`);
    assert.match(page, new RegExp(`<html lang="${language}">`));
    assert.match(page, new RegExp(`href="/privacy/${other}"`));
    assert.doesNotMatch(page, /<script|<mark|https?:/);
    return page.match(/<(h1|h2|p|li)>/g);
  });
  assert.deepEqual(notices[0], notices[1]);
});

test("both Workers name only our own buckets, and production has its own", () => {
  for (const name of ["app", "pages"]) {
    const { env: { production }, ...development } = settings(name);
    for (const part of [development, production]) assert.ok([part.name, ...part.r2_buckets.map(bucket => bucket.bucket_name)].every(value => value.startsWith("track-trace-")), name);
    assert.notEqual(development.name, production.name);
    assert.notEqual(development.r2_buckets[0].bucket_name, production.r2_buckets[0].bucket_name);
    assert.equal(production.workers_dev, false);
  }
});

test("a merge publishes nothing", () => {
  // The app needs the Worker on its own host, so the old host must never serve a new build.
  assert.deepEqual(JSON.parse(read("vercel.json")).git, { deploymentEnabled: false });
});
