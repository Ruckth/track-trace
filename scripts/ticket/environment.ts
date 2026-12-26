/**
 * The real adapters behind the CLI and SDK: this checkout's settings, the
 * Keychain session, and image tools that load only when an image is used.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { chmod, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { config as loadEnvironment } from "dotenv";
import { loadPorts } from "../worktree-ports.mjs";
import { FileConfigStore } from "./config";
import type { Deployment } from "./deployment";
import { MacOsKeychainCredentialStore, type CredentialStore, type StoredCredential } from "./keychain";
import type { TicketImages } from "./images";
import { ConvexTicketRemote } from "./remote";
import type { TicketCliDeps } from "./run";
import { studyFolder } from "./study-folder";

/** Seeded by `seed:install`; exists only on a loopback backend with LOCAL_FIXTURES_ENABLED. */
const LOCAL_OWNER = "owner@local.test";

/** The launcher passes the checkout it belongs to, so commands work from any folder. */
export const checkoutRoot = () => process.env.TICKET_ROOT ?? process.cwd();

/**
 * Fixture sessions for the disposable backend. They authenticate nothing else,
 * so they stay in the ignored `.convex` folder and never touch the Keychain.
 * Runs do not lock: a lost rotation only signs the fixture Owner in again.
 */
class LocalCredentialStore implements CredentialStore {
  constructor(private readonly path: string) {}
  async get() {
    try { return JSON.parse(await readFile(this.path, "utf8")) as StoredCredential; } catch { return null; }
  }
  async set(_target: Deployment, credential: StoredCredential) {
    await mkdir(dirname(this.path), { recursive: true });
    await writeFile(this.path, JSON.stringify(credential), { mode: 0o600 });
    await chmod(this.path, 0o600);
  }
  async delete() { await rm(this.path, { force: true }); }
  async exclusive<T>(fn: () => Promise<T>) { return await fn(); }
}

/** Decoding and upload libraries take longer to load than a whole text command. */
class LazyImages implements TicketImages {
  private loaded?: Promise<TicketImages>;
  private load() {
    return this.loaded ??= import("./images").then(({ UploadThingTicketImages }) => new UploadThingTicketImages(process.env.UPLOADTHING_TOKEN));
  }
  async prepare(sources: string[]) { return await (await this.load()).prepare(sources); }
  async upload(files: File[]) { return await (await this.load()).upload(files); }
}

/** The shared development deployment, so a new machine needs no URL. Its name is an identifier, not a secret. */
function recordedDevelopmentUrl(root: string) {
  const { deployment } = JSON.parse(readFileSync(join(root, "scripts", "dev-reset.config.json"), "utf8")) as { deployment: string };
  return `https://${deployment.replace(/^dev:/, "")}.convex.cloud`;
}

export function defaultDeps(target: Deployment): TicketCliDeps {
  const root = checkoutRoot();
  loadEnvironment({ path: [join(root, ".env.local"), join(root, ".env")], quiet: true });
  const local = target === "local";
  const remote = new ConvexTicketRemote();
  const ports = loadPorts(root);
  return {
    remote,
    config: new FileConfigStore(),
    credentials: local ? new LocalCredentialStore(join(root, ".convex", "ticket-session.json")) : new MacOsKeychainCredentialStore(),
    // Named staff identity only; the server refuses the fixture Owner anywhere but a loopback backend.
    signIn: local
      ? url => remote.signInLocalFixture(url, LOCAL_OWNER)
      : async url => (await import("./google-login")).googleLoopbackSignIn(remote, url, { port: Number(process.env.TICKET_LOGIN_PORT) || undefined }),
    newRequestId: randomUUID,
    now: Date.now,
    env: {
      ...process.env,
      TICKET_CONVEX_URL: process.env.TICKET_CONVEX_URL || recordedDevelopmentUrl(root),
      TICKET_LOCAL_CONVEX_URL: `http://127.0.0.1:${ports.CONVEX_CLOUD_PORT}`,
      TICKET_LOCAL_CONVEX_SITE_URL: `http://127.0.0.1:${ports.CONVEX_SITE_PORT}`,
    },
    images: new LazyImages(),
    studies: studyFolder(root),
    pictures: { small: async url => await (await import("./study-pictures")).linkedPictures.small(url) },
  };
}
