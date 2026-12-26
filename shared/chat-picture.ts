/**
 * The pictures a LINE group gets. LINE shows a picture only from an open https
 * address, so these are the only files anyone can open without signing in:
 * small copies somebody chose, under a random name that says nothing. Convex
 * answers every look, so taking a copy back closes its address at once.
 * See docs/line-bots.md.
 */

/** The copy in R2: 128 random bits. */
export const CHAT_FILE = /^chat\/[0-9a-f]{32}$/;
export const chatFile = (name: string) => `chat/${name}`;
/** The open address on the app's own host. */
export const chatPicturePath = (name: string) => `/v1/chat-picture/${name}.jpg`;
export const CHAT_PICTURE_PATH = /^\/v1\/chat-picture\/([0-9a-f]{32})\.jpg$/;
/** Where the Worker asks Convex, signed. 200: open. 404: not. */
export const chatPictureCheckPath = (name: string) => `/v1/chat-pictures/${name}`;

/** What LINE takes: at most 1024 pixels on either side. */
export const CHAT_PICTURE_SIDE = 1024;
export const CHAT_PICTURE_BYTES = 1024 * 1024;
export const CHAT_PICTURES = 3;
