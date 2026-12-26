#!/usr/bin/env node
// `pnpm agent:setup`: make a fresh git worktree ready for `pnpm dev` and
// `pnpm check` in one step. Idempotent; safe to re-run.
//   1. copy .env.local from the main checkout (it is gitignored)
//   2. claim a free port slot and write .env.worktree
//   3. install dependencies from the shared pnpm store
//   4. start this checkout's own local Convex backend, push the schema and add
//      the sample data
// Node builtins only: this runs before node_modules exists.
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import { pushLocalWithIdentityEnv, seedLocalFixtures } from "./local-identity-env.mjs";
import { PORTS_FILE, loadPorts, portsForSlot, readPortsFile, slotUsable, FETCH_BLOCKED_PORTS } from "./worktree-ports.mjs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8" }).trim();
const here = git("rev-parse", "--show-toplevel");
const commonDir = git("rev-parse", "--path-format=absolute", "--git-common-dir");
const main = path.dirname(commonDir);
const isMain = path.resolve(here) === path.resolve(main);
// convex-local.mjs parks the real .env.local here while the CLI runs.
const ENV_BACKUP = ".env.local.shared-backup";

function run(command, args) {
  console.log(`\n$ ${command} ${args.join(" ")}`);
  const result = spawnSync(command, args, { stdio: "inherit", cwd: here });
  if (result.status !== 0) {
    console.error(`agent:setup failed at: ${command} ${args.join(" ")}`);
    process.exit(result.status ?? 1);
  }
}

// macOS lets a wildcard listen succeed beside a loopback-only one, so probe both.
function listens(port, host) {
  return new Promise((resolve) => {
    const server = net.createServer().once("error", () => resolve(false));
    server.listen(port, host, () => server.close(() => resolve(true)));
  });
}
const portFree = async (port) => (await listens(port)) && (await listens(port, "127.0.0.1"));

/** Atomic mkdir lock in the shared git dir, so concurrent setups never pick the same slot. */
async function withLock(fn) {
  const lock = path.join(commonDir, "agent-setup.lock");
  for (let attempt = 0; ; attempt++) {
    try {
      mkdirSync(lock);
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      if (Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > 60_000) rmSync(lock, { recursive: true, force: true });
      if (attempt > 600) throw new Error(`Timed out waiting for ${lock}`);
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  try {
    return await fn();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

async function claimPorts() {
  const worktrees = git("worktree", "list", "--porcelain")
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => line.slice("worktree ".length));
  const taken = new Set(worktrees.map((dir) => readPortsFile(dir)?.CONVEX_CLOUD_PORT).filter(Boolean));
  for (let slot = 1; slot < 100; slot++) {
    const ports = portsForSlot(slot);
    if (taken.has(ports.CONVEX_CLOUD_PORT) || !slotUsable(slot)) continue;
    const free = await Promise.all(Object.values(ports).map(portFree));
    if (free.every(Boolean)) {
      writeFileSync(path.join(here, PORTS_FILE), Object.entries(ports).map(([k, v]) => `${k}=${v}\n`).join(""));
      return;
    }
  }
  throw new Error("No free port slot between 4010 and 4999");
}

if (!isMain && !existsSync(path.join(here, ".env.local"))) {
  // While the main checkout runs `pnpm dev`, its .env.local is the CLI's rewrite.
  const source = [ENV_BACKUP, ".env.local"].map((name) => path.join(main, name)).find(existsSync);
  if (source) {
    copyFileSync(source, path.join(here, ".env.local"));
    console.log("Copied .env.local from the main checkout.");
  }
}

// A slot claimed before blocked ports were excluded is reclaimed, unless the
// Convex CLI is running here on the old ports.
if (!isMain) await withLock(async () => {
  const claimed = readPortsFile(here);
  const blocked = claimed && Object.values(claimed).some((port) => FETCH_BLOCKED_PORTS.has(port));
  if (!claimed || (blocked && !existsSync(path.join(here, ENV_BACKUP)))) await claimPorts();
});

run("pnpm", ["install", "--frozen-lockfile", "--prefer-offline"]);
// Bundles the Ticket CLI now, so an agent's first `./ticket` is already fast.
spawnSync(process.execPath, ["scripts/ticket.mjs", "help"], { cwd: here, stdio: "ignore" });

if (existsSync(path.join(here, ENV_BACKUP))) {
  console.log(`\nSkipped the schema push: ${ENV_BACKUP} exists, so the Convex CLI is running here (pnpm dev pushes on its own) or an earlier run was interrupted.`);
} else {
  console.log("\n$ pnpm convex:local (with local identity placeholders)");
  if (pushLocalWithIdentityEnv(here) !== 0) {
    console.error("agent:setup failed at: pnpm convex:local");
    process.exit(1);
  }
  // The checkout is usable without it, so a refusal is reported, not fatal.
  if (!seedLocalFixtures(here)) console.warn("Sample data was not added. `pnpm convex:local run seed:run '{}'` shows why.");
}

const ports = loadPorts(here);
console.log(`
Ready. This checkout uses:
  web     http://localhost:${ports.VITE_PORT}
  files   http://127.0.0.1:${ports.UPLOAD_API_PORT}
  convex  http://127.0.0.1:${ports.CONVEX_CLOUD_PORT} (site ${ports.CONVEX_SITE_PORT})
  pages   http://127.0.0.1:${ports.PAGE_FILES_PORT}
Tickets:
  ./ticket          shared development; the first time, ./ticket login
  ./ticket --local  sample data in this checkout, while pnpm dev runs
Next: pnpm dev, and push to a draft PR so CI runs pnpm check before you report work as done.`);
