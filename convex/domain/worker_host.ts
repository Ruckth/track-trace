/** Talking to our two Workers at Cloudflare: the settings of each, and signed requests that may be sent twice. */
import { SECRET_LENGTH, signRequest } from "../../shared/signing";

export type WorkerHost = { url: string; secret: string };

/** The Worker's address and the secret both sides hold. Nothing when either is missing. */
export function workerHost(url = "", secret = ""): WorkerHost | null {
  const address = url.trim().replace(/\/+$/, "");
  return address && secret.length >= SECRET_LENGTH ? { url: address, secret } : null;
}

/** Waits before the second and third try. Every request may arrive twice without harm. */
const AGAIN_MS = [300, 1_500];

/** `sha256` is the hash of the body. Uses the network, so only actions can call it. */
export async function sendSigned({ url, secret }: WorkerHost, method: "GET" | "PUT" | "DELETE", path: string, { body, signal, ...signed }: { sha256?: string; type?: string; body?: BodyInit; signal?: AbortSignal } = {}) {
  for (let tries = 0; ; tries++) {
    const last = tries === AGAIN_MS.length;
    try {
      const response = await fetch(`${url}${path}`, { method, body, headers: await signRequest(secret, { method, path, ...signed }), redirect: "error", signal });
      if (last || response.status < 500 && response.status !== 429) return response;
    } catch (error) { if (last || signal?.aborted) throw error; }
    await new Promise(resolve => setTimeout(resolve, AGAIN_MS[tries]));
  }
}
