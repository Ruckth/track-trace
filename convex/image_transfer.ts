import { v } from "convex/values";
import { sendWork, takeWork } from "./domain/page_files";

/** A picture on its way to or from the Node runtime: the bytes, or the name of a file that waits at Cloudflare. */
export const imageTransfer = v.union(v.bytes(), v.string());
type Transfer = ArrayBuffer | string;

// Node actions have a 5 MiB serialized argument/result limit, including base64.
export const INLINE_BYTES = 3 * 1024 * 1024;

/** `room` is what is left of the inline budget when one call carries several images. */
export const packImage = async (bytes: ArrayBuffer, room = INLINE_BYTES): Promise<Transfer> => bytes.byteLength <= room ? bytes : await sendWork(bytes);

/** Each picture can be taken once. */
export const unpackImage = async (payload: Transfer) => typeof payload === "string" ? await takeWork(payload) : payload;
