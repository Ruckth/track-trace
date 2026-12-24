// Per-checkout development ports, so parallel worktrees never share a server.
// `pnpm agent:setup` writes .env.worktree; without it the main checkout's
// historical ports apply. Node builtins only: setup runs before installation.
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export const PORTS_FILE = ".env.worktree";

export const DEFAULT_PORTS = {
  CONVEX_CLOUD_PORT: 3212,
  CONVEX_SITE_PORT: 3213,
  UPLOAD_API_PORT: 8787,
  VITE_PORT: 5173,
  PAGE_FILES_PORT: 8788,
};

// WHATWG fetch refuses these ports ("bad port"), so Node clients such as the
// Convex CLI can never reach a backend listening on them.
export const FETCH_BLOCKED_PORTS = new Set([4045, 4190, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);

/** True when every port of the slot is reachable through fetch. */
export function slotUsable(slot) {
  return Object.values(portsForSlot(slot)).every((port) => !FETCH_BLOCKED_PORTS.has(port));
}

/** Slot n >= 1 owns five consecutive ports starting at 4000 + 10n. */
export function portsForSlot(slot) {
  const base = 4000 + slot * 10;
  return { CONVEX_CLOUD_PORT: base, CONVEX_SITE_PORT: base + 1, UPLOAD_API_PORT: base + 2, VITE_PORT: base + 3, PAGE_FILES_PORT: base + 4 };
}

/** Reads a checkout's ports file, or null when it has none. */
export function readPortsFile(dir = process.cwd()) {
  const file = path.join(dir, PORTS_FILE);
  if (!existsSync(file)) return null;
  const ports = {};
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const match = /^([A-Z_]+)=(\d+)\s*$/.exec(line.trim());
    if (match && match[1] in DEFAULT_PORTS) ports[match[1]] = Number(match[2]);
  }
  // Worktrees made before the page Worker existed: the port after their last one.
  if (ports.CONVEX_CLOUD_PORT && !ports.PAGE_FILES_PORT) ports.PAGE_FILES_PORT = ports.CONVEX_CLOUD_PORT + 4;
  return ports;
}

export function loadPorts(dir = process.cwd()) {
  return { ...DEFAULT_PORTS, ...readPortsFile(dir) };
}

/** The only browser origins allowed to publish Ticket pages to this checkout's local backend. */
export function localAppOrigins(ports = loadPorts()) {
  return `http://localhost:${ports.VITE_PORT},http://127.0.0.1:${ports.VITE_PORT}`;
}

/**
 * What the local Convex backend needs to use this checkout's page Worker. The
 * secret protects nothing: both sides run on this computer with sample data.
 */
export function localPageFiles(ports = loadPorts()) {
  return { PAGE_FILES_URL: `http://127.0.0.1:${ports.PAGE_FILES_PORT}`, PAGE_FILES_SECRET: "local-only-page-files-secret-0123456789" };
}
