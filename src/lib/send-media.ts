import { SMALL_PIXELS } from "../../shared/media-pass";
import { withoutMetadata } from "../../shared/raster-structure";
import { sendMedia as send, type SendMediaOptions, type SendRequest } from "../../shared/send-media";
export { mediaTargets } from "../../shared/send-media";

/** A phone that changes from Wi-Fi to mobile can leave a request hanging without an error. */
const QUIET_MS = 45_000;

/** `fetch` does not say how much of a file is gone; this does. */
const request: SendRequest = (method, url, { headers, body, signal, onBytes }) => new Promise((resolve, reject) => {
  const xhr = new XMLHttpRequest(), stop = () => xhr.abort();
  let quiet: ReturnType<typeof setTimeout> | undefined;
  const alive = () => {
    clearTimeout(quiet);
    quiet = setTimeout(() => { reject(new Error("Upload connection lost")); xhr.abort(); }, QUIET_MS);
  };
  xhr.open(method, url);
  for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value);
  xhr.upload.onprogress = event => { alive(); onBytes?.(event.loaded); };
  xhr.onload = () => {
    let answer: unknown = null;
    try { answer = JSON.parse(xhr.responseText); } catch { /* Not every answer has a body. */ }
    resolve({ status: xhr.status, body: answer });
  };
  xhr.onerror = xhr.ontimeout = () => reject(new Error("Upload connection lost"));
  xhr.onabort = () => reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
  xhr.onloadend = () => { clearTimeout(quiet); signal?.removeEventListener("abort", stop); };
  signal?.addEventListener("abort", stop, { once: true });
  alive();
  xhr.send(body ?? null);
});

/** Lists show a photo at most this large, twice as sharp for good screens. */
const PHOTO_SIDE = 160;

function draw(source: CanvasImageSource, width: number, height: number, scale: number) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.min(SMALL_PIXELS, Math.round(width * scale)));
  canvas.height = Math.max(1, Math.min(SMALL_PIXELS, Math.round(height * scale)));
  const context = canvas.getContext("2d");
  if (!context) return undefined;
  context.imageSmoothingQuality = "high";
  // JPEG, for browsers that cannot make WebP, has no transparency.
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/webp", 0.6))
    .then(blob => blob?.type === "image/webp" ? blob : new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/jpeg", 0.7)));
}

async function still(file: Blob) {
  const video = document.createElement("video"), url = URL.createObjectURL(file);
  try {
    video.muted = video.playsInline = true;
    video.preload = "auto";
    await new Promise<void>((resolve, reject) => {
      const late = setTimeout(() => reject(new Error("No picture in time")), 5_000);
      video.onerror = () => { clearTimeout(late); reject(new Error("Not playable here")); };
      video.onloadeddata = () => { video.currentTime = Math.min(0.5, (video.duration || 0) / 2); };
      video.onseeked = () => { clearTimeout(late); resolve(); };
      video.src = url;
    });
    return await draw(video, video.videoWidth, video.videoHeight, Math.min(1, 480 / Math.max(video.videoWidth, video.videoHeight)));
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

/** The few kilobytes that stand for a photo or video in lists. */
export async function smallCopy(file: Blob, type: string) {
  let picture: Blob | null | undefined;
  if (type.startsWith("video/")) picture = await still(file);
  else {
    const image = await createImageBitmap(file);
    // The short side fills its place, so a tall screenshot is not cut to a blur.
    try { picture = await draw(image, image.width, image.height, Math.min(1, PHOTO_SIDE / Math.min(image.width, image.height), SMALL_PIXELS / Math.max(image.width, image.height))); } finally { image.close(); }
  }
  return picture ? new Blob([withoutMetadata(new Uint8Array(await picture.arrayBuffer()), picture.type)], { type: picture.type }) : undefined;
}

/** Sends photos and videos from this browser. */
export const sendMedia = (files: Parameters<typeof send>[0], options: Pick<SendMediaOptions, "resumed" | "onProgress" | "signal">) =>
  // The app's own host serves the files too, so no new connection is needed.
  send(files, { ...options, host: "", request, small: smallCopy });
