/**
 * Addresses that open an app with a text ready. The person picks the chat there, so
 * nothing is sent from here. The page and the staff app use the same ones.
 */
export const appLink = {
  /** LINE's list of chats. Its app on a phone knows this address; LINE on a computer does not. */
  line: (text: string) => `https://line.me/R/share?text=${encodeURIComponent(text)}`,
  whatsapp: (text: string) => `https://wa.me/?text=${encodeURIComponent(text)}`,
  /** Mail wants both characters at the end of a line. */
  email: (text: string, subject?: string) => `mailto:?${subject ? `subject=${encodeURIComponent(subject)}&` : ""}body=${encodeURIComponent(text.replace(/\r?\n/g, "\r\n"))}`,
};
/** LINE in a browser of a computer. It sends a link, never only a text, and asks to sign in to LINE first. */
export const lineOnComputer = (url: string, text: string) => `https://social-plugins.line.me/lineit/share?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`;
export type ShareApp = keyof typeof appLink;
