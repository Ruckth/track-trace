/**
 * The address of a page: `/p/{key}` with, for the first minute, a pass the page
 * Worker believes by itself. See shared/signing.ts for how both sides sign.
 */
import { fromBase64Url, SIGNATURE, sign, signatureMatches, toBase64Url } from "./signing";

/** What an address opens: Convex's answer when the Worker asks about it. */
export type PageView = {
  /** The folder in the bucket. */
  folder: string;
  /** The file that opens when the address names none. */
  entry: string;
  /** Our own code drew the page, so it may do a little more than one from an agent. */
  drawn: boolean;
  /** Who may show the page in a frame. Empty: nobody. */
  frames: string[];
};
/** The same inside the address, which always names its file. The Worker believes it until then, in seconds. */
export type PagePass = Omit<PageView, "entry"> & { until: number };

export const PASS_SECONDS = 60;
const PASS = "track-trace-page-pass-1";
const ADDRESS = new RegExp(`^(${SIGNATURE})(?:\\.([A-Za-z0-9_-]{1,2000})\\.(${SIGNATURE}))?$`);

/** `{key}.{pass}.{signature}`: the part of the address between `/p/` and the file. */
export async function makePass(secret: string, key: string, pass: PagePass) {
  const text = toBase64Url(new TextEncoder().encode(JSON.stringify([pass.folder, pass.until, pass.frames, pass.drawn])));
  return `${key}.${text}.${await sign(secret, PASS, [key, text])}`;
}

/** Splits an address. `null` when it is not one of ours or somebody changed it. An ended pass still names its key. */
export async function readPass(secret: string, segment: string): Promise<{ key: string; pass?: PagePass } | null> {
  const match = ADDRESS.exec(segment);
  if (!match) return null;
  const [, key, text, signature] = match;
  if (text === undefined) return { key };
  if (!await signatureMatches(secret, PASS, [key, text], signature)) return null;
  const [folder, until, frames, drawn] = JSON.parse(new TextDecoder().decode(fromBase64Url(text))) as [string, number, string[], boolean];
  return { key, pass: { folder, until, frames, drawn } };
}

/** `pages/{page}/{version}`. Made by Convex; the Worker accepts nothing else. */
export const PAGE_FOLDER = /^pages\/[A-Za-z0-9_-]{1,64}\/[0-9a-f]{16}$/;
/** Pictures on their way between two actions of Convex, each under 32 random hex digits. No address opens them. */
export const WORK_FOLDER = "work";
export const pageViewPath = (key: string) => `/v1/page-views/${key}`;
