#!/usr/bin/env node
// One of our Cloudflare Workers on this computer: `app` (photos, videos and the
// app) or `pages`. Part of `pnpm dev`. It uses no Cloudflare account: every binding
// is local. Each keeps its own folder in .wrangler/state, because a Worker stops
// when another one opens the same database at that moment.
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { loadPorts, localWorkers } from "./worktree-ports.mjs";

const [name] = process.argv.slice(2), ports = loadPorts(), worker = localWorkers(ports)[name];
if (!worker) { console.error("Usage: node scripts/local-worker.mjs app|pages"); process.exit(1); }
// The app Worker serves the last build at its own port. Without one, `pnpm dev` still shows the app through Vite.
mkdirSync("dist", { recursive: true });
const env = { ...process.env };
// A key in the caller's shell must never turn a local run into a real one.
for (const key of Object.keys(env)) if (/^(CLOUDFLARE|CF)_/.test(key)) delete env[key];
const child = spawn("wrangler", [
  "dev", "--config", `workers/${name}/wrangler.jsonc`, "--local", "--ip", "127.0.0.1", "--port", String(worker.port), "--inspector-port", "0",
  "--persist-to", `.wrangler/state/${name}`, "--show-interactive-dev-session", "false", "--log-level", "warn",
  "--var", `${worker.secretName}:${worker.secret}`, `CONVEX_SITE_URL:http://127.0.0.1:${ports.CONVEX_SITE_PORT}`,
  // The browser checks do not wait a minute to see that something was taken back.
  ...(env.REMEMBER_SECONDS ? [`REMEMBER_SECONDS:${env.REMEMBER_SECONDS}`] : []),
], { stdio: ["ignore", "inherit", "inherit"], env });
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => child.kill(signal));
child.on("error", error => { console.error(`${error.message} (run through pnpm: pnpm dev)`); process.exit(1); });
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
