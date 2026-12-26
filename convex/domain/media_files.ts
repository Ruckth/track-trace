/**
 * Photos and videos live in Cloudflare R2, behind the app Worker (workers/app).
 * This is the only module that knows its settings: it makes the rights to send a
 * file, reads the receipts, makes the addresses, and removes files.
 * See docs/media-files.md.
 */
import type { Doc, Id } from "../_generated/dataModel";
import { chatFile } from "../../shared/chat-picture";
import { makeGrant, makeReceipt, mediaAddress, receiptMatches } from "../../shared/media-pass";
import { sha256Hex } from "../../shared/ticket-pages";
import { sendSigned, workerHost } from "./worker_host";

export type MediaFile = Doc<"tickets">["media"][number];

export const mediaFilesHost = () => workerHost(process.env.MEDIA_FILES_URL, process.env.MEDIA_FILES_SECRET);
function host() {
  const found = mediaFilesHost();
  if (!found) throw new Error("MEDIA_STORAGE_NOT_CONFIGURED");
  return found;
}

/** 128 random bits, made here before the file exists. */
export const newMediaKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, "0")).join("");

/** The right to send one file until `until`. */
export const grantFor = (file: MediaFile, until: number) => makeGrant(host().secret, { key: file.key, size: file.size, type: file.type, until: Math.floor(until / 1000) });
export const receiptFor = (key: string) => makeReceipt(host().secret, key);
export const receiptIsGood = (key: string, receipt: string) => receiptMatches(host().secret, key, receipt);

/**
 * The files of a Ticket with their addresses for one signed-in person. The
 * address is a path on the app's own host and does not change while they are
 * signed in. The Worker asks `media_views:mayRead` whether it still opens.
 */
export async function withAddresses<File extends MediaFile>(files: readonly File[], session: Id<"sessionAdmissions">, ticket: Id<"tickets">) {
  const found = mediaFilesHost();
  return await Promise.all(files.map(async file => ({ ...file, url: found ? await mediaAddress(found.secret, { session, ticket }, file.key) : "/m/unavailable" })));
}
/** The same address for a tool outside the browser. */
export const fullAddress = (url: string) => `${mediaFilesHost()?.url ?? ""}${url}`;

export const newLineFile = () => `line/${newMediaKey()}`;

/** Sends a screenshot that Convex downloaded from LINE. Sending it twice is fine. */
export async function storeLineFile(key: string, file: { bytes: Uint8Array<ArrayBuffer>; sha256: string; contentType: string }) {
  const response = await sendSigned(host(), "PUT", `/files/${key}`, { sha256: file.sha256, type: file.contentType, body: file.bytes });
  if (response.status !== 204) throw new Error(`MEDIA_NOT_STORED: ${response.status}`);
}

/** Sends the open copy of a chosen picture (shared/chat-picture.ts). Sending it twice is fine. */
export async function storeChatFile(name: string, bytes: Uint8Array<ArrayBuffer>) {
  const response = await sendSigned(host(), "PUT", `/files/${chatFile(name)}`, { sha256: await sha256Hex(bytes), type: "image/jpeg", body: bytes });
  if (response.status !== 204) throw new Error(`MEDIA_NOT_STORED: ${response.status}`);
}

/** Removes the files and their small pictures. Removing twice is fine. */
export async function deleteMedia(keys: readonly string[], signal?: AbortSignal) {
  const body = new TextEncoder().encode(JSON.stringify(keys));
  const response = await sendSigned(host(), "DELETE", "/files", { sha256: await sha256Hex(body), type: "application/json", body, signal });
  if (response.status !== 204) throw new Error(`MEDIA_NOT_DELETED: ${response.status}`);
}
