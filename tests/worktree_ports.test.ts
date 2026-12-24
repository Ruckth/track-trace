import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { DEFAULT_PORTS, FETCH_BLOCKED_PORTS, loadPorts, portsForSlot, slotUsable } from "../scripts/worktree-ports.mjs";

test("worktree slots never include a port that fetch refuses", () => {
  assert.equal(slotUsable(19), false, "slot 19 owns 4190 (ManageSieve)");
  for (let slot = 1; slot < 100; slot++) {
    if (!slotUsable(slot)) continue;
    for (const port of Object.values(portsForSlot(slot))) assert.ok(!FETCH_BLOCKED_PORTS.has(port));
  }
});

test("a worktree made before the page Worker gets its own port for it", () => {
  const dir = mkdtempSync(join(tmpdir(), "ports-"));
  try {
    assert.equal(loadPorts(dir).PAGE_FILES_PORT, DEFAULT_PORTS.PAGE_FILES_PORT);
    writeFileSync(join(dir, ".env.worktree"), "CONVEX_CLOUD_PORT=4070\nCONVEX_SITE_PORT=4071\nUPLOAD_API_PORT=4072\nVITE_PORT=4073\n");
    assert.deepEqual(loadPorts(dir), portsForSlot(7));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
