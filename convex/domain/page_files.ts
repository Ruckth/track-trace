/**
 * Files of template pages live in Cloudflare R2, behind the page Worker
 * (workers/pages). This is the only module that talks to it: send, remove, and
 * make the address of a page somebody may open. Whether they may is decided by
 * the caller. Sending and removing use the network, so only actions can do that.
 */
import { makePass, PAGE_FOLDER, PASS_SECONDS } from "../../shared/page-pass";
import { SECRET_LENGTH, signRequest } from "../../shared/signing";
import { encodePagePath, sha256Hex, TEMPLATE_ENTRY } from "../../shared/ticket-pages";

/** The Worker's address and the secret both sides hold. */
export function pageFilesHost() {
  const url = (process.env.PAGE_FILES_URL ?? "").replace(/\/+$/, ""), secret = process.env.PAGE_FILES_SECRET ?? "";
  return url && secret.length >= SECRET_LENGTH ? { url, secret } : null;
}
function host() {
  const found = pageFilesHost();
  if (!found) throw new Error("PAGE_HOST_NOT_CONFIGURED");
  return found;
}

/** A new version of a page gets a new folder, so an address never shows half of two versions. */
export const pageFolder = (pageId: string, manifestSha256: string) => `pages/${pageId}/${manifestSha256.slice(0, 16)}`;

/** The hosts that may show a page in a frame: the Ticket app. */
export const pageFrames = () => (process.env.TICKET_APP_ORIGINS ?? "").split(",").map(origin => origin.trim().replace(/\/+$/, "")).filter(Boolean);

/** Waits before the second and third try. Both requests may arrive twice without harm. */
const AGAIN_MS = [300, 1_500];

async function send(method: "PUT" | "DELETE", path: string, sha256: string, type: string, body: BodyInit) {
  const { url, secret } = host();
  for (let tries = 0; ; tries++) {
    const last = tries === AGAIN_MS.length;
    try {
      const response = await fetch(`${url}${path}`, { method, body, headers: await signRequest(secret, { method, path, sha256, type }), redirect: "error" });
      if (last || response.status < 500 && response.status !== 429) return response;
    } catch (error) { if (last) throw error; }
    await new Promise(resolve => setTimeout(resolve, AGAIN_MS[tries]));
  }
}

/** Sending the same file again is fine: same name, same content. */
export async function storePageFile(folder: string, file: { path: string; sha256: string; contentType: string; bytes: Blob }) {
  // Without a type of its own, so the request carries exactly the type that was signed.
  const response = await send("PUT", `/files/${folder}/${encodePagePath(file.path)}`, file.sha256, file.contentType, await file.bytes.arrayBuffer());
  if (response.status !== 201) throw new Error(`PAGE_FILE_NOT_STORED: ${response.status}`);
}

export async function deletePageFiles(folder: string, paths: readonly string[]) {
  const body = new TextEncoder().encode(JSON.stringify(paths));
  const response = await send("DELETE", `/files/${folder}`, await sha256Hex(body), "application/json", body);
  if (response.status !== 204) throw new Error(`PAGE_FILES_NOT_DELETED: ${response.status}`);
}

/** The private address of a page. It opens at once; after a minute the Worker asks Convex again and again. */
export async function pageAddress(key: string, folder: string, frames = pageFrames(), seconds = PASS_SECONDS) {
  const { url, secret } = host();
  if (!PAGE_FOLDER.test(folder)) throw new Error("PAGE_FOLDER_INVALID");
  return `${url}/p/${await makePass(secret, key, { folder, until: Math.floor(Date.now() / 1000) + seconds, frames })}/${TEMPLATE_ENTRY}`;
}
