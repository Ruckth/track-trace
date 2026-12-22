/** Reads `--page receipt.html#total`: HTML files a step shows to staff, and the place to look at in each. */
import { readFile } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import { isPageHtml, isPageSpot, sha256Hex } from "../../shared/ticket-pages";
import { inputError } from "./errors";
import { readPageBundle, type PageBundle } from "./pages";

export type StepPage = { path: string; spot?: string };
/** One upload and the places in it to link, in the order they were given. */
export type StepPageSet = { bundle: PageBundle; pages: StepPage[] };

function readSpec(spec: string) {
  const at = spec.lastIndexOf("#");
  const file = at < 0 ? spec : spec.slice(0, at);
  const spot = at < 0 ? undefined : spec.slice(at + 1);
  if (!isPageHtml(file) || (spot !== undefined && !isPageSpot(spot))) {
    throw inputError("STEP_PAGE_INVALID", `"${spec}" must look like receipt.html or receipt.html#total.`);
  }
  return { file, spot };
}

/** Without a folder every file is sent alone; with one, pages can share its styles, pictures and scripts. */
export async function readStepPages(specs: readonly string[], folder?: string): Promise<StepPageSet[]> {
  const sets = new Map<string, StepPageSet>();
  for (const spec of specs) {
    const { file, spot } = readSpec(spec);
    let path: string;
    let set: StepPageSet | undefined;
    if (folder === undefined) {
      const key = resolve(file);
      set = sets.get(key) ?? { bundle: await readPageBundle(file), pages: [] };
      sets.set(key, set);
      path = set.bundle.entry;
    } else {
      // Both `--pages out --page a.html` and `--pages out --page out/a.html` name the same file.
      const inside = relative(resolve(folder), resolve(file)).split(sep).join("/");
      path = inside.startsWith("..") ? file.replace(/^\.\//, "") : inside;
      set = sets.get(folder) ?? { bundle: await readPageBundle(folder, path), pages: [] };
      sets.set(folder, set);
      if (!set.bundle.files.some(item => item.path === path)) throw inputError("STEP_PAGE_INVALID", `"${path}" is not in "${folder}".`);
    }
    // A script may build the place later, so the word itself is enough.
    if (spot !== undefined && !new TextDecoder().decode(set.bundle.files.find(item => item.path === path)!.bytes).includes(spot)) {
      throw inputError("STEP_PAGE_INVALID", `"${path}" has no id="${spot}". Add it to the part staff should look at.`);
    }
    set.pages.push({ path, ...(spot === undefined ? {} : { spot }) });
  }
  return [...sets.values()];
}

/** The same page from the same person keeps one upload, so sending it again is free. */
export async function stepPageRequestId(ticket: string, person: string | null, bundle: PageBundle) {
  const files = await Promise.all(bundle.files.map(async file => [file.path, await sha256Hex(file.bytes)]));
  return await sha256Hex(new TextEncoder().encode(JSON.stringify(["step-page", ticket, person, bundle.entry, files.sort()])));
}
