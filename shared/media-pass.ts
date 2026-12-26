/**
 * Photos and videos between the app, the app Worker and Convex.
 *
 * - Convex makes the name of a file before a byte is sent, with a **grant**: the
 *   right to store this one file, of this size and type, until a set time.
 * - The Worker checks the file and answers with a **receipt**. Convex believes a
 *   Ticket's files only with their receipts.
 * - A **view address** belongs to one signed-in person and one Ticket. It stays
 *   the same while they are signed in, so the browser keeps what it downloaded.
 *   The Worker asks Convex whether that person may still read that Ticket.
 */
import { fromBase64Url, SIGNATURE, sign, signatureMatches, toBase64Url } from "./signing";

/** Random and made by Convex, so nobody can guess or choose one. */
export const MEDIA_KEY = /^[0-9a-f]{32}$/;
/** The photo or video itself, and the small picture that stands for it in lists. */
export type MediaSize = "file" | "small";
/** What is kept under one name. `upload` is a note about a video that arrives in pieces; nobody can open it. */
export const MEDIA_PARTS = ["file", "small", "upload"] as const;
export const mediaObject = (key: string, size: typeof MEDIA_PARTS[number]) => `media/${key}/${size}`;

/** A screenshot from LINE. Convex sends it, and nobody else is ever told its name. */
export const LINE_FILE = /^line\/[0-9a-f]{32}$/;
export const LINE_BYTES = 8 * 1024 * 1024;
/** Where the Worker asks for one, with the reader's own sign-in. */
export const lineViewPath = (media: string) => `/v1/line-capture/media/${media}`;
/** Convex's answer when that person may see it now. */
export type LineView = { key: string };

/** Larger files travel in pieces, so a dropped line costs one piece. R2 wants equal pieces of 5 MiB or more. */
export const PIECE_BYTES = 8 * 1024 * 1024;
/** A small picture is a few kilobytes; a still from a video somewhat more. */
export const SMALL_BYTES = 128 * 1024;
export const SMALL_PIXELS = 640;
export const GRANT_HEADER = "x-upload-grant";

export type MediaGrant = { key: string; size: number; type: string; /** Seconds. */ until: number };
const GRANT = "track-trace-media-grant-1", RECEIPT = "track-trace-media-receipt-1", VIEW = "track-trace-media-view-1";

export async function makeGrant(secret: string, grant: MediaGrant) {
  const text = toBase64Url(new TextEncoder().encode(JSON.stringify([grant.key, grant.size, grant.type, grant.until])));
  return `${text}.${await sign(secret, GRANT, [text])}`;
}

export async function readGrant(secret: string, value: string | null, now = Date.now()): Promise<MediaGrant | null> {
  const [text = "", signature] = (value ?? "").split(".");
  if (!/^[A-Za-z0-9_-]{1,400}$/.test(text) || !await signatureMatches(secret, GRANT, [text], signature)) return null;
  const [key, size, type, until] = JSON.parse(new TextDecoder().decode(fromBase64Url(text))) as [string, number, string, number];
  return until * 1000 > now ? { key, size, type, until } : null;
}

/** "This file is stored, and is what its grant said." */
export const makeReceipt = (secret: string, key: string) => sign(secret, RECEIPT, [key]);
export const receiptMatches = (secret: string, key: string, receipt: string) => signatureMatches(secret, RECEIPT, [key], receipt);

/** Who looks, at which Ticket. Both are Convex IDs, not secrets. */
export type MediaViewer = { session: string; ticket: string };
const VIEW_SEGMENT = new RegExp(`^([a-z0-9]{1,64})\\.([a-z0-9]{1,64})\\.(${SIGNATURE})$`);

/** `/m/{session}.{ticket}.{signature}/{key}/file`. */
export async function mediaAddress(secret: string, { session, ticket }: MediaViewer, key: string) {
  return `/m/${session}.${ticket}.${await sign(secret, VIEW, [session, ticket, key])}/${key}/file`;
}
/** The same file's small picture. Any other address stays as it is. */
export const smallAddress = (address: string) => address.replace(/^((?:https?:\/\/[^/]+)?\/m\/[^/]+\/[0-9a-f]{32})\/file$/, "$1/small");

export async function readMediaAddress(secret: string, pathname: string): Promise<(MediaViewer & { key: string; size: MediaSize }) | null> {
  const [, , pass = "", key = "", size = "", ...rest] = pathname.split("/");
  const match = VIEW_SEGMENT.exec(pass);
  if (!match || rest.length || !MEDIA_KEY.test(key) || size !== "file" && size !== "small") return null;
  const [, session, ticket, signature] = match;
  return await signatureMatches(secret, VIEW, [session, ticket, key], signature) ? { session, ticket, key, size } : null;
}

/** Where the Worker asks. 200: yes. 404: no. */
export const mediaViewPath = ({ session, ticket }: MediaViewer) => `/v1/media-views/${session}/${ticket}`;
