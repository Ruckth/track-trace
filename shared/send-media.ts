/**
 * Sends photos and videos to the app Worker (shared/media-pass.ts). The browser
 * and the Ticket CLI use the same steps and bring their own way to make a
 * request, because only the browser shows how far a file is.
 */
import { GRANT_HEADER, PIECE_BYTES } from "./media-pass";

/** Where one file goes, from `uploads:createUploadIntent`. A used upload already has its receipts. */
export type MediaTarget = { key: string; name: string; size: number; type: string; grant?: string; receipt?: string };
export type StoredMedia = { key: string; receipt: string };
export type SendRequest = (method: string, url: string, options: { headers: Record<string, string>; body?: Blob | string; signal?: AbortSignal; onBytes?: (sent: number) => void }) =>
  Promise<{ status: number; body: unknown }>;
export type SendMediaOptions = {
  /** The Worker's address. In the browser it is the app's own host. */
  host: string;
  /** The files may have been sent before, so ask first. */
  resumed: boolean;
  request: SendRequest;
  /** A picture of a few kilobytes that stands for the file in lists. The file also goes without one. */
  small?: (file: Blob, type: string) => Promise<Blob | undefined>;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
  wait?: (ms: number, signal?: AbortSignal) => Promise<void>;
};

/** The Worker looked at the file and does not take it. Trying again changes nothing. */
export class MediaRefusedError extends Error {
  constructor(readonly status: number, image: boolean) { super(status === 422 ? image ? "IMAGE_INVALID" : "VIDEO_INVALID" : "UPLOAD_NOT_ALLOWED"); }
}

/** The Worker answered every try, and never with a yes or a no. */
class UploadFailedError extends Error {}

const FILES_AT_ONCE = 3, PIECES_AT_ONCE = 2;
/** Waits before each new try, for a line that comes and goes. */
const AGAIN_MS = [500, 1_500, 4_000, 10_000];
const pause = (ms: number, signal?: AbortSignal) => new Promise<void>((resolve, reject) => {
  const stop = () => { clearTimeout(timer); reject(signal!.reason); };
  const timer = setTimeout(() => { signal?.removeEventListener("abort", stop); resolve(); }, ms);
  signal?.addEventListener("abort", stop, { once: true });
});

async function inTurn<T>(items: readonly T[], atOnce: number, work: (item: T) => Promise<void>) {
  const waiting = [...items];
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, async () => {
    for (let item = waiting.shift(); item !== undefined; item = waiting.shift()) await work(item);
  }));
}

/** Pieces that arrived, for as long as this page is open: sending again continues there. */
const started = new Map<string, { upload: string; etags: (string | undefined)[] }>();

/** Sends every file and gives back their receipts, in the same order. */
export async function sendMedia(files: readonly { target: MediaTarget; file: Blob }[], options: SendMediaOptions): Promise<StoredMedia[]> {
  const { host, request, signal, small, resumed, onProgress, wait = pause } = options;
  // Stop everything when one file cannot go: the Ticket needs all of them.
  const stop = new AbortController(), forward = () => stop.abort(signal!.reason);
  if (signal?.aborted) forward(); else signal?.addEventListener("abort", forward, { once: true });
  const total = files.reduce((sum, { file }) => sum + file.size, 0) || 1, sent = new Map<string, number>();
  let shown = -1;
  const progress = (part: string, bytes: number) => {
    sent.set(part, bytes);
    const percent = Math.min(100, Math.round([...sent.values()].reduce((sum, value) => sum + value, 0) / total * 100));
    // A lost piece starts again; the bar waits for it and never goes back.
    if (percent > shown) onProgress?.(shown = percent);
  };

  async function call(target: MediaTarget, method: string, path: string, body?: Blob | string, part?: string) {
    for (let tries = 0; ; tries++) {
      stop.signal.throwIfAborted();
      let answer: Awaited<ReturnType<SendRequest>> | undefined, lost: unknown;
      try {
        answer = await request(method, `${host}/u/${target.key}${path}`, {
          headers: { [GRANT_HEADER]: target.grant ?? "" }, body, signal: stop.signal, ...(part ? { onBytes: bytes => progress(part, bytes) } : {}),
        });
      } catch (error) { lost = error; }
      if (answer && answer.status < 500 && answer.status !== 429) return answer;
      stop.signal.throwIfAborted();
      if (tries === AGAIN_MS.length) throw lost ?? new UploadFailedError(`Upload answered ${answer!.status}`);
      await wait(AGAIN_MS[tries], stop.signal);
    }
  }
  const receiptIn = (answer: { status: number; body: unknown }) => answer.status === 200 ? (answer.body as { receipt?: string } | null)?.receipt : undefined;
  const refused = (target: MediaTarget, answer: { status: number }) => new MediaRefusedError(answer.status, target.type.startsWith("image/"));

  async function inPieces(target: MediaTarget, file: Blob) {
    let state = started.get(target.key);
    if (!state) {
      const answer = await call(target, "POST", "/pieces"), there = receiptIn(answer), upload = (answer.body as { upload?: string } | null)?.upload;
      if (there) return there;
      if (answer.status !== 201 || !upload) throw refused(target, answer);
      started.set(target.key, state = { upload, etags: Array.from({ length: Math.ceil(file.size / PIECE_BYTES) }) });
    }
    const { upload, etags } = state, query = `?upload=${encodeURIComponent(upload)}`;
    const piece = (index: number) => file.slice(index * PIECE_BYTES, (index + 1) * PIECE_BYTES);
    await inTurn([...etags.keys()], PIECES_AT_ONCE, async index => {
      const part = `${target.key}/${index}`, body = piece(index);
      if (!etags[index]) {
        const answer = await call(target, "PUT", `/pieces/${index + 1}${query}`, body, part);
        // The whole file is there already: only its last answer was lost.
        if (answer.status === 409) return;
        const etag = (answer.body as { etag?: string } | null)?.etag;
        if (answer.status !== 200 || !etag) throw refused(target, answer);
        etags[index] = etag;
      }
      progress(part, body.size);
    });
    const answer = await call(target, "POST", `/finish${query}`, JSON.stringify(etags))
      // These pieces do not fit together, so the next try sends all of them again.
      .catch(error => { if (error instanceof UploadFailedError) started.delete(target.key); throw error; });
    const receipt = receiptIn(answer);
    started.delete(target.key);
    if (!receipt) throw refused(target, answer);
    return receipt;
  }

  async function whole(target: MediaTarget, file: Blob) {
    const answer = await call(target, "PUT", "", file, target.key), receipt = receiptIn(answer);
    if (!receipt) throw refused(target, answer);
    return receipt;
  }

  async function sendSmall(target: MediaTarget, file: Blob) {
    try {
      const picture = await small?.(file, target.type);
      if (picture) await call(target, "PUT", "/small", picture);
    } catch { stop.signal.throwIfAborted(); /* The list shows the photo itself, or a sign for a video. */ }
  }

  const receipts = new Map<string, string>();
  try {
    await inTurn(files, FILES_AT_ONCE, async ({ target, file }) => {
      const there = target.receipt ?? (resumed ? receiptIn(await call(target, "GET", "")) : undefined);
      const receipt = there ?? (await Promise.all([file.size > PIECE_BYTES ? inPieces(target, file) : whole(target, file), sendSmall(target, file)]))[0];
      // The whole file counts now, so its pieces no longer do.
      for (const part of [...sent.keys()]) if (part.startsWith(`${target.key}/`)) sent.delete(part);
      progress(target.key, file.size);
      receipts.set(target.key, receipt);
    });
  } catch (error) { stop.abort(error); throw error; } finally { signal?.removeEventListener("abort", forward); }
  return files.map(({ target }) => ({ key: target.key, receipt: receipts.get(target.key)! }));
}

/** Pairs what is sent with where it goes: the same name, size and type. */
export function mediaTargets<File extends { name: string; size: number; type: string }>(files: readonly File[], targets: readonly MediaTarget[]) {
  const free = [...targets];
  return files.map(file => {
    const index = free.findIndex(target => target.name === file.name && target.size === file.size && target.type === file.type);
    if (index < 0) throw new Error("UPLOAD_INCOMPLETE");
    return free.splice(index, 1)[0];
  });
}
