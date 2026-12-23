#!/usr/bin/env node
// The page Worker on this computer, with a bucket in .wrangler/state. Part of
// `pnpm dev`. It uses no Cloudflare account: every binding is local.
import { spawn } from "node:child_process";
import { loadPorts, localPageFiles } from "../worktree-ports.mjs";

const ports = loadPorts();
const env = { ...process.env };
// A key in the caller's shell must never turn a local run into a real one.
for (const name of Object.keys(env)) if (/^(CLOUDFLARE|CF)_/.test(name)) delete env[name];
const child = spawn("wrangler", [
  "dev", "--config", "workers/pages/wrangler.jsonc", "--local", "--ip", "127.0.0.1", "--port", String(ports.PAGE_FILES_PORT), "--inspector-port", "0",
  "--persist-to", ".wrangler/state", "--show-interactive-dev-session", "false", "--log-level", "warn",
  "--var", `PAGE_FILES_SECRET:${localPageFiles(ports).PAGE_FILES_SECRET}`, `CONVEX_SITE_URL:http://127.0.0.1:${ports.CONVEX_SITE_PORT}`,
], { stdio: ["ignore", "inherit", "inherit"], env });
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => child.kill(signal));
child.on("error", error => { console.error(`${error.message} (run through pnpm: pnpm dev)`); process.exit(1); });
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
