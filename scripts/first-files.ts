import type { Plugin, Rollup } from "vite";

const ENTRY = "src/main.tsx";
const APP = "src/app/app.tsx";
/** What `preloadPlan` can ask for, by the module that starts it. */
const PARTS = {
  staff: "src/app/staff-entry.tsx",
  customer: "src/app/customer-entry.tsx",
  board: "src/components/staff-board.tsx",
  ticket: "src/features/tickets/ticket-detail-content.tsx",
  answer: "src/features/questions/answer-view.tsx",
};

/** The files each part needs on top of the first script and the app, following static imports. */
export function firstFiles(bundle: Rollup.OutputBundle, base = "/") {
  const chunks = Object.values(bundle).filter(item => item.type === "chunk");
  const load = (module: string, seen: Set<string>) => {
    const chunk = chunks.find(item => item.moduleIds.some(id => id.replace(/\\/g, "/").endsWith(`/${module}`)));
    if (!chunk) throw new Error(`The build has no chunk with ${module}`);
    const added: string[] = [];
    const visit = (file: string) => {
      const item = bundle[file];
      if (seen.has(file) || item?.type !== "chunk") return;
      seen.add(file);
      added.push(base + file);
      item.imports.forEach(visit);
    };
    visit(chunk.fileName);
    return added;
  };
  const seen = new Set<string>();
  load(ENTRY, seen);
  const app = load(APP, seen);
  const parts = Object.fromEntries(Object.entries(PARTS).map(([part, module]) => [part, load(module, new Set(seen))]));
  return { app, parts: parts as Record<keyof typeof PARTS, string[]> };
}

/**
 * Names the first screen's files in index.html. The page asks for the app beside
 * the first script, and the first script asks for the files of its address
 * (src/app/first-files.ts), instead of each waiting for the one before it.
 */
export function firstFilesPlugin(): Plugin {
  let base = "/";
  return {
    name: "first-files",
    apply: "build",
    configResolved(config) { base = config.base; },
    transformIndexHtml: {
      order: "post",
      handler(_html, { bundle, path }) {
        // Other pages, such as the visual pilot's, have none of these files.
        if (!bundle || path !== "/index.html") return;
        const { app, parts } = firstFiles(bundle, base);
        return [
          ...app.map(href => ({ tag: "link", attrs: { rel: "modulepreload", crossorigin: true, href }, injectTo: "head" as const })),
          // Plain data, not a script: a content security policy needs no hash for it.
          { tag: "script", attrs: { type: "application/json", id: "first-files" }, children: JSON.stringify(parts), injectTo: "head" as const },
        ];
      },
    },
  };
}
