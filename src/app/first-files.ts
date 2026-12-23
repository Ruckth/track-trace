import type { WorkspacePart, WorkspacePlan } from "./workspace-plan";

/** Where the build writes the file names (scripts/first-files.ts). The dev server has none. */
export const FIRST_FILES_ID = "first-files";
export type FirstFiles = Record<WorkspacePlan["workspace"] | WorkspacePart, string[]>;

/** A linked Ticket opens over the board, so the board's files wait until the staff workspace asks for them. */
export const headStartParts = ({ workspace, parts }: WorkspacePlan) =>
  [workspace, ...parts.length > 1 ? parts.filter(part => part !== "board") : parts];

/**
 * Starts a workspace's downloads by file name. The app code that imports them is
 * still on its way, and waiting for it would leave the line idle for a round trip.
 * Only a head start: the app imports the same files and reports a real failure.
 */
export function preloadFiles(plan: WorkspacePlan) {
  const names = document.getElementById(FIRST_FILES_ID)?.textContent;
  if (!names) return;
  const files = JSON.parse(names) as FirstFiles;
  for (const href of new Set(headStartParts(plan).flatMap(part => files[part]))) {
    document.head.append(Object.assign(document.createElement("link"), { rel: "modulepreload", crossOrigin: "", href }));
  }
}
