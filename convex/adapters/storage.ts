import type { StorageDeletionOutcome } from "../../shared/ticket-contracts";
import { deleteMedia, mediaFilesHost } from "../domain/media_files";

/** What a cleanup job needs of the place where files are. Tests put their own in its place. */
export type Storage = { deleteFiles(keys: string[], signal?: AbortSignal): Promise<StorageDeletionOutcome> };

export class StorageConfigurationError extends Error {
  readonly code = "STORAGE_NOT_CONFIGURED";
  constructor() { super("STORAGE_NOT_CONFIGURED"); }
}

/** Called at the action entry point, never during module loading. */
export function createStorage(): Storage {
  if (!mediaFilesHost()) throw new StorageConfigurationError();
  return {
    async deleteFiles(keys, signal) {
      if (!keys.length) return { outcome: "deleted" };
      // Without an answer nobody knows, so the job asks again. A name that is already gone counts as deleted.
      try { await deleteMedia(keys, signal); return { outcome: "deleted" }; } catch { return { outcome: "unknown" }; }
    },
  };
}
