/**
 * Files of Ticket pages live in Cloudflare R2, behind the page Worker
 * (workers/pages). This is the only module that talks to it: send, read back, remove,
 * and make the address of a page somebody may open. Whether they may is decided by
 * the caller. All but the address use the network, so only actions can do that.
 */
import { makePass, PAGE_FOLDER, PASS_SECONDS, WORK_FOLDER, type PageView } from "../../shared/page-pass";
import { encodePagePath, sha256Hex } from "../../shared/ticket-pages";
import { sendSigned, workerHost } from "./worker_host";

export const pageFilesHost = () => workerHost(process.env.PAGE_FILES_URL, process.env.PAGE_FILES_SECRET);
function host() {
  const found = pageFilesHost();
  if (!found) throw new Error("PAGE_HOST_NOT_CONFIGURED");
  return found;
}

/** A new version of a page gets a new folder, so an address never shows half of two versions. */
export const pageFolder = (pageId: string, manifestSha256: string) => `pages/${pageId}/${manifestSha256.slice(0, 16)}`;

/** The hosts that may show a page in a frame: the Ticket app. */
export const pageFrames = () => (process.env.TICKET_APP_ORIGINS ?? "").split(",").map(origin => origin.trim().replace(/\/+$/, "")).filter(Boolean);

/** Sending the same file again is fine: same name, same content. */
export async function storePageFile(folder: string, file: { path: string; sha256: string; contentType: string; bytes: Blob | ArrayBuffer }) {
  // Without a type of its own, so the request carries exactly the type that was signed.
  const bytes = file.bytes instanceof Blob ? await file.bytes.arrayBuffer() : file.bytes;
  const response = await sendSigned(host(), "PUT", `/files/${folder}/${encodePagePath(file.path)}`, { sha256: file.sha256, type: file.contentType, body: bytes });
  if (response.status !== 201) throw new Error(`PAGE_FILE_NOT_STORED: ${response.status}`);
}

/** The bytes of a file nobody can open: what a page was made from, or a picture on its way. */
export async function readPageFile(folder: string, path: string) {
  const response = await sendSigned(host(), "GET", `/files/${folder}/${encodePagePath(path)}`);
  if (response.status === 404) return null;
  if (response.status !== 200) throw new Error(`PAGE_FILE_NOT_READ: ${response.status}`);
  return await response.arrayBuffer();
}

export async function deletePageFiles(folder: string, paths: readonly string[]) {
  const body = new TextEncoder().encode(JSON.stringify(paths));
  const response = await sendSigned(host(), "DELETE", `/files/${folder}`, { sha256: await sha256Hex(body), type: "application/json", body });
  if (response.status !== 204) throw new Error(`PAGE_FILES_NOT_DELETED: ${response.status}`);
}

/**
 * A big picture on its way between two of our own actions: an argument holds 5 MiB at most.
 * Whoever takes it removes it. The bucket throws away what nobody took after a day.
 */
export async function sendWork(bytes: ArrayBuffer) {
  const name = Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");
  await storePageFile(WORK_FOLDER, { path: name, sha256: await sha256Hex(bytes), contentType: "application/octet-stream", bytes });
  return name;
}
export async function takeWork(name: string) {
  const bytes = await readPageFile(WORK_FOLDER, name);
  if (!bytes) throw new Error("PAGE_PUBLISH_UNKNOWN");
  try { await deletePageFiles(WORK_FOLDER, [name]); } catch { /* The bucket removes it later. */ }
  return bytes;
}

/** A private address of a page. It opens at once; after a minute the Worker asks Convex again and again. */
export async function pageAddress(key: string, { folder, entry, drawn, frames }: PageView, path = entry, seconds = PASS_SECONDS) {
  const { url, secret } = host();
  if (!PAGE_FOLDER.test(folder)) throw new Error("PAGE_FOLDER_INVALID");
  return `${url}/p/${await makePass(secret, key, { folder, until: Math.floor(Date.now() / 1000) + seconds, frames, drawn })}/${encodePagePath(path)}`;
}
