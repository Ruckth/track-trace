export type CameraProvider = Pick<MediaDevices, "getUserMedia"> & Partial<Pick<MediaDevices, "enumerateDevices">>;

/** The camera on the back of a phone, or the one that looks at its owner. */
export type CameraSide = "environment" | "user";

/** Why there is no picture. */
export type CameraProblem = "blocked" | "none" | "busy" | "ended";

/**
 * Without a size the browser gives 640 × 480, too small to read a receipt. Always the wide numbers: the browser
 * turns the picture on an upright phone, and asking for upright numbers records sideways on some iPhones.
 */
export const cameraVideo = (side: CameraSide, sized = true): MediaTrackConstraints => ({
  facingMode: { ideal: side },
  ...(sized ? { width: { ideal: 1920 }, height: { ideal: 1440 } } : {}),
});

export function supportsCamera(provider: Partial<CameraProvider> | undefined): provider is CameraProvider {
  return typeof provider?.getUserMedia === "function";
}

export function stopCameraStream(stream: Pick<MediaStream, "getTracks"> | null) {
  for (const track of stream?.getTracks() ?? []) track.stop();
}

export function cameraProblem(error: unknown): CameraProblem {
  const name = typeof error === "object" && error !== null && "name" in error ? String(error.name) : "";
  if (name === "NotAllowedError" || name === "SecurityError") return "blocked";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "none";
  if (name === "NotReadableError" || name === "AbortError") return "busy";
  return "ended";
}

/** A place that opens web pages inside another app. Some of them have no camera for a page. */
export function insideApp(userAgent: string): "line" | "other" | null {
  if (/\bLine\//i.test(userAgent)) return "line";
  return /FBAN|FBAV|Instagram|; wv\)/.test(userAgent) ? "other" : null;
}

/** The menu of Chrome on Android has its own words for turning a camera on. */
export const isAndroidChrome = (userAgent: string) => /Android/.test(userAgent) && /Chrome\//.test(userAgent) && insideApp(userAgent) === null;
