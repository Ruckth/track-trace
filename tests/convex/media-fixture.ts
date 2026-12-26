import { makeReceipt } from "../../shared/media-pass";

/** Settings of an app Worker that is never called. Tests make its receipts themselves. */
export const MEDIA_ENV = { MEDIA_FILES_URL: "https://files.fixture.invalid", MEDIA_FILES_SECRET: "fixture-media-files-secret-0123456789" };

/** What a client hands in after it sent the files of an upload: their names and the Worker's receipts. */
export const sentMedia = (upload: { files: readonly { key: string }[] }) => Promise.all(upload.files.map(async ({ key }) =>
  ({ key, receipt: await makeReceipt(MEDIA_ENV.MEDIA_FILES_SECRET, key) })));
