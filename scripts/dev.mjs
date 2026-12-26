#!/usr/bin/env node
// `pnpm dev`: Vite, the app Worker, the page Worker and the local Convex backend. Each reads this
// checkout's ports itself (scripts/worktree-ports.mjs); only the browser's Convex
// URLs are set here, so production builds never see local addresses.
import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadPorts, localAppOrigins, localWorkerSettings } from "./worktree-ports.mjs";

const ports = loadPorts();
const cloud = `http://127.0.0.1:${ports.CONVEX_CLOUD_PORT}`;
console.log(`Ports: web ${ports.VITE_PORT}, files ${ports.UPLOAD_API_PORT}, convex ${ports.CONVEX_CLOUD_PORT}/${ports.CONVEX_SITE_PORT}, pages ${ports.PAGE_FILES_PORT}`);

// Ticket page publishing accepts browser writes only from this checkout's app.
// The wrapper targets only the local backend, so no shared deployment changes.
const directory = mkdtempSync(path.join(tmpdir(), "local-pages-"));
const settings = path.join(directory, "pages.env");
writeFileSync(settings, Object.entries({ TICKET_APP_ORIGINS: localAppOrigins(ports), ...localWorkerSettings(ports) }).map(([name, value]) => `${name}=${value}\n`).join(""));
const pages = spawnSync("node", ["scripts/convex-local.mjs", "env", "set", "--from-file", settings, "--force"], { stdio: ["ignore", "ignore", "inherit"] });
rmSync(directory, { recursive: true, force: true });
if (pages.status !== 0) console.warn("Could not configure the local Workers; photos and pages will be refused.");

const env = { ...process.env, VITE_CONVEX_URL: cloud, VITE_CONVEX_SITE_URL: `http://127.0.0.1:${ports.CONVEX_SITE_PORT}` };
const child = spawn("concurrently", ["-k", "-n", "vite,app,pages,convex", "vite", "node scripts/local-worker.mjs app", "node scripts/local-worker.mjs pages", "pnpm run dev:convex"], { stdio: "inherit", env });
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => child.kill(signal));
child.on("error", (error) => {
  console.error(`${error.message} (run through pnpm: pnpm dev)`);
  process.exit(1);
});
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
