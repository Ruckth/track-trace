/**
 * The address of a page: `/p/{key}` with, for the first minute, a pass the page
 * Worker believes by itself. See shared/signing.ts for how both sides sign.
 */
import { fromBase64Url, SIGNATURE, sign, signatureMatches, toBase64Url } from "./signing";

/** What an address opens. The first minute the Worker believes the address itself. */
export type PagePass = {
  /** The folder in the bucket. */
  folder: string;
  /** When the pass ends, in seconds. Later the Worker asks Convex. */
  until: number;
  /** Who may show the page in a frame. Empty: nobody. */
  frames: string[];
};
/** Convex's answer when the Worker asks about an address. */
export type PageView = Pick<PagePass, "folder" | "frames">;

export const PASS_SECONDS = 60;
const PASS = "track-trace-page-pass-1";
const ADDRESS = new RegExp(`^(${SIGNATURE})(?:\\.([A-Za-z0-9_-]{1,2000})\\.(${SIGNATURE}))?$`);

/** `{key}.{pass}.{signature}`: the part of the address between `/p/` and the file. */
export async function makePass(secret: string, key: string, pass: PagePass) {
  const text = toBase64Url(new TextEncoder().encode(JSON.stringify([pass.folder, pass.until, pass.frames])));
  return `${key}.${text}.${await sign(secret, PASS, [key, text])}`;
}

/** Splits an address. `null` when it is not one of ours or somebody changed it. An ended pass still names its key. */
export async function readPass(secret: string, segment: string): Promise<{ key: string; pass?: PagePass } | null> {
  const match = ADDRESS.exec(segment);
  if (!match) return null;
  const [, key, text, signature] = match;
  if (text === undefined) return { key };
  if (!await signatureMatches(secret, PASS, [key, text], signature)) return null;
  const [folder, until, frames] = JSON.parse(new TextDecoder().decode(fromBase64Url(text))) as [string, number, string[]];
  return { key, pass: { folder, until, frames } };
}

/** `pages/{page}/{version}`. Made by Convex; the Worker accepts nothing else. */
export const PAGE_FOLDER = /^pages\/[A-Za-z0-9_-]{1,64}\/[0-9a-f]{16}$/;
export const pageViewPath = (key: string) => `/v1/page-views/${key}`;
