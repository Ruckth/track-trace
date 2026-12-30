import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { build } from "esbuild";

const root = path.resolve(import.meta.dirname, "..");

// The first load budget has room to hide one of these, so they are named here.
test("no screen of a customer downloads wording or tools that only staff use", async () => {
  const screens = ["src/app/customer-entry.tsx", "src/features/tickets/chat/customer-issue.tsx", "src/features/questions/answer-view.tsx"];
  const { metafile } = await build({
    absWorkingDir: root, outdir: "customer-downloads", write: false, metafile: true, entryPoints: screens,
    bundle: true, splitting: true, format: "esm", jsx: "automatic", logLevel: "error",
    alias: { "@": "./src", "@convex": "./convex" }, loader: { ".webp": "file", ".css": "empty" }, packages: "external",
  });
  // What each screen loads before it can show, so lazy imports are left out.
  const seen = new Set<string>();
  const visit = (name: string) => {
    if (seen.has(name)) return;
    seen.add(name);
    for (const item of metafile.outputs[name].imports) if (item.kind === "import-statement" && !item.external) visit(item.path);
  };
  for (const [name, output] of Object.entries(metafile.outputs)) if (screens.includes(output.entryPoint ?? "")) visit(name);
  const sources = [...seen].flatMap(name => Object.keys(metafile.outputs[name].inputs));
  assert.ok(sources.includes("src/features/tickets/ticket-reply-form.tsx"));
  assert.deepEqual(sources.filter(source => /staff-copy|staff-question-copy|staff-reply-form|adapters\/staff-asks/.test(source)), []);
});
