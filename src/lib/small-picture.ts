export { smallAddress as smallPictureUrl } from "../../shared/media-pass";

/** Downloads the photo that is likely to be opened next, behind everything else. */
export function fetchPhoto(file: { type: string; url: string } | undefined) {
  if (file?.type.startsWith("image/")) Object.assign(new Image(), { fetchPriority: "low", src: file.url });
}
