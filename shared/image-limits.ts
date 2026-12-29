/** Kept apart from image-optimization.ts, so checking a file's size never loads the image header reader. */
export const IMAGE_SOURCE_BYTES = 20 * 1024 * 1024;

/** How much smaller the small copy of a photo is: its short side fills a picture in a chat, and its long side stays within what the store takes. */
export const smallScale = (width: number, height: number) => Math.min(1, 320 / Math.min(width, height), 640 / Math.max(width, height));
