#!/usr/bin/env node
// `pnpm agent:new <name> [base]`: give an agent its own worktree and branch,
// ready to run. Creates ../<checkout>-worktrees/<name> on branch
// agent/<name> from [base], then runs agent:setup. The default base is the
// newest origin/main, because the main checkout is often many merges behind.
import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";

const [name, chosenBase] = process.argv.slice(2);
if (!name || !/^[a-z0-9][a-z0-9._-]*$/i.test(name)) {
  console.error("Usage: pnpm agent:new <name> [base]   (name: letters, digits, '.', '_' or '-')");
  process.exit(2);
}

const main = path.dirname(execFileSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { encoding: "utf8" }).trim());
const dir = path.join(path.dirname(main), `${path.basename(main)}-worktrees`, name);
const step = (command, args, cwd) => {
  const result = spawnSync(command, args, { stdio: "inherit", cwd });
  if (result.status !== 0) process.exit(result.status ?? 1);
};

function newestMain() {
  // Without a remote or a connection, start from what this checkout has.
  const fetched = spawnSync("git", ["fetch", "--quiet", "origin", "main"], { stdio: "inherit", cwd: main, timeout: 60_000 });
  if (fetched.status === 0) return "origin/main";
  console.warn("Could not fetch origin/main; starting from the current HEAD.");
  return "HEAD";
}

step("git", ["worktree", "add", "--no-track", "-b", `agent/${name}`, dir, chosenBase ?? newestMain()], main);
step("node", [path.join(dir, "scripts/agent-setup.mjs")], dir);
console.log(`\nWork in: cd ${dir}\nWhen merged: git worktree remove ${dir} && git branch -d agent/${name}`);
