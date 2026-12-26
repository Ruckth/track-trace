import { sendSigned, workerHost } from "../../convex/domain/worker_host";
import { LINE_FILE, MEDIA_KEY } from "../../shared/media-pass";
import { sha256Hex } from "../../shared/ticket-pages";
import type { ResetProvider } from "./core";

/** Local execution never constructs a network client. Arbitrary keys remain unresolved. */
export function fakeResetProvider(): ResetProvider {
  return { kind: "fake", verify: async () => {}, owns: key => key.startsWith("local-fake-"), delete: async () => ({ outcome: "deleted" }) };
}

/**
 * The app Worker of this development installation. Only it holds the secret, it
 * reaches one bucket, and it removes exactly the names it is given. A name this
 * app never makes, such as one of the storage used before, stays unresolved.
 */
export function workerResetProvider(url: string | undefined, secret: string | undefined): ResetProvider {
  const host = workerHost(url, secret);
  if (!host) throw new Error("RESET_PROVIDER_NOT_CONFIGURED");
  async function remove(keys: string[]) {
    const body = new TextEncoder().encode(JSON.stringify(keys));
    return (await sendSigned(host!, "DELETE", "/files", { sha256: await sha256Hex(body), type: "application/json", body, signal: AbortSignal.timeout(20_000) })).status === 204;
  }
  const owns = (key: string) => MEDIA_KEY.test(key) || LINE_FILE.test(key);
  let verified = false;
  return {
    kind: "worker",
    // Removing nothing proves that this Worker knows the secret.
    async verify() {
      if (!await remove([]).catch(() => false)) throw new Error("RESET_PROVIDER_UNVERIFIED");
      verified = true;
    },
    owns,
    async delete(key) {
      if (!verified || !owns(key)) throw new Error("RESET_PROVIDER_OWNERSHIP_UNVERIFIED");
      return { outcome: await remove([key]) ? "deleted" : "unknown" };
    },
  };
}
