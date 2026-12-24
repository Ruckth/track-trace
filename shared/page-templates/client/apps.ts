/**
 * Addresses that open an app with a text ready. Opening a link gives that provider the text.
 * The person still chooses the recipient and sends it there. The page and the staff app use the same ones.
 */
export const appLink = {
  /** LINE's list of chats. Its app on a phone knows this address; LINE on a computer does not. */
  line: (text: string) => `https://line.me/R/share?text=${encodeURIComponent(text)}`,
  whatsapp: (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`,
  /** Mail wants both characters at the end of a line. */
  email: (text: string, subject?: string) => `mailto:?${subject ? `subject=${encodeURIComponent(subject)}&` : ""}body=${encodeURIComponent(text.replace(/\r?\n/g, "\r\n"))}`,
};

/** Check the actual message in this frame, since the browser may refuse just this share. */
export function canShareWithDevice(data: ShareData) {
  return typeof navigator.share === "function" && !!navigator.canShare?.(data);
}

/** Cancelling the picker is a normal way to return. A refusal leaves Copy as a separate choice. */
export async function shareWithDevice(data: ShareData, refused: () => void) {
  try {
    await navigator.share(data);
  } catch (error) {
    if (!(error instanceof Error && error.name === "AbortError")) refused();
  }
}
