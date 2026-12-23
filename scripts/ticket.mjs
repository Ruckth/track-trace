#!/usr/bin/env node
// Starts the Ticket CLI from a bundle, so a run costs one Node start instead of
// a TypeScript compile. The bundle is rebuilt whenever a source it was made
// from changes; nothing has to be built or cleared by hand.
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cache = path.join(root, "node_modules", ".cache", "ticket");
const manifest = path.join(cache, "manifest.json");
const HOUR = 3_600_000;

/** Size and time are enough to notice an edit, a branch switch or an install. */
function stamp(file) {
  const { mtimeMs, size } = statSync(path.join(root, file));
  return `${mtimeMs}:${size}`;
}

function freshBundle() {
  try {
    const { entry, sources } = JSON.parse(readFileSync(manifest, "utf8"));
    for (const [file, saved] of sources) if (stamp(file) !== saved) return null;
    const bundle = path.join(cache, entry);
    statSync(bundle);
    markUsed(path.dirname(bundle));
    return bundle;
  } catch { return null; }
}

/** Clearing goes by last use: a run loads parts of its bundle, such as the image tools, only when it needs them. */
function markUsed(directory) {
  const now = new Date();
  try { utimesSync(directory, now, now); } catch { /* A read-only checkout still runs. */ }
}

async function build() {
  const { build: bundle } = await import("esbuild").catch(() => {
    console.error("error DEPENDENCIES_MISSING: Run `pnpm install` in this checkout first.");
    process.exit(1);
  });
  const started = Date.now();
  const name = `build-${process.pid}-${started}`;
  const { metafile } = await bundle({
    absWorkingDir: root, entryPoints: ["scripts/ticket.ts"], outdir: path.join(cache, name), metafile: true, logLevel: "error",
    bundle: true, splitting: true, format: "esm", platform: "node", target: `node${process.versions.node}`,
    // Native addon; resolved from node_modules only when an image is used.
    external: ["sharp", "playwright"],
    banner: { js: 'import { createRequire as bundleRequire } from "node:module"; const require = bundleRequire(import.meta.url);' },
  });
  const files = ["pnpm-lock.yaml", "scripts/ticket.mjs", ...Object.keys(metafile.inputs).filter(file => !file.includes("node_modules/"))];
  // A file saved while bundling may be newer than the bundle: use it once, keep nothing.
  if (files.every(file => statSync(path.join(root, file)).mtimeMs < started)) {
    mkdirSync(cache, { recursive: true });
    const draft = path.join(cache, `${name}.json`);
    writeFileSync(draft, JSON.stringify({ entry: `${name}/ticket.js`, sources: files.map(file => [file, stamp(file)]) }));
    renameSync(draft, manifest);
  }
  // Another run may still be using a recent bundle.
  for (const old of readdirSync(cache)) {
    const target = path.join(cache, old);
    if (old.startsWith("build-") && old !== name && started - (statSync(target, { throwIfNoEntry: false })?.mtimeMs ?? started) > HOUR) rmSync(target, { recursive: true, force: true });
  }
  return path.join(cache, name, "ticket.js");
}

process.env.TICKET_ROOT = root;
await import(pathToFileURL(freshBundle() ?? await build()).href);
