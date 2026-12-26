/** Where a few kilobytes of an uploaded photo are served; any other address stays as it is. */
export function smallPictureUrl(url: string) {
  const key = /^https:\/\/[\w-]+\.ufs\.sh\/f\/([\w-]+)$/.exec(url)?.[1];
  return key ? `/api/small-picture?key=${key}` : url;
}

/** Downloads the photo that is likely to be opened next, behind everything else. */
export function fetchPhoto(file: { type: string; url: string } | undefined) {
  if (file?.type.startsWith("image/")) Object.assign(new Image(), { fetchPriority: "low", src: file.url });
}
