import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

const req = createRequire(import.meta.url);
const pluginReactReq = createRequire(req.resolve("@vitejs/plugin-react"));
const babel = pluginReactReq("@babel/core") as {
  transformSync: (code: string, opts: Record<string, unknown>) => { code?: string | null } | null;
};
const reactCompiler = req("babel-plugin-react-compiler");

const repoRoot = path.resolve(import.meta.dirname, "..");

function collectSourceFiles(dir: string): string[] {
  const result: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) result.push(...collectSourceFiles(full));
    else if (/\.(ts|tsx)$/.test(entry.name) && !entry.name.endsWith(".d.ts")) result.push(full);
  }
  return result.sort();
}

function enclosingFunctionName(code: string, line: number): string {
  const lines = code.split("\n");
  for (let i = Math.min(line - 1, lines.length - 1); i >= 0; i--) {
    const match = lines[i].match(
      /^(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+([A-Za-z0-9_$]+)|^(?:export\s+)?const\s+([A-Z][A-Za-z0-9_$]*|use[A-Z][A-Za-z0-9_$]*)\s*=/,
    );
    if (match) return match[1] || match[2];
  }
  return "(anonymous)";
}

/**
 * A named function that the compiler moved into a cache block. It hides the variable of the same name around it,
 * which then stays undefined for the first render. An arrow function in a `const` compiles correctly.
 */
const lostFunctions = (compiled: string) => [...compiled.matchAll(/^\s+(?:async )?function (\w+)\(/gm)].map(match => match[1])
  .filter(name => new RegExp(`\\$\\[\\d+\\] = ${name};\\s*\\} else \\{[^}]*\\b${name} = \\$\\[`).test(compiled));

/**
 * Known remaining React Compiler skips:
 * - Core workspace shells kept uncompiled after browser regressions (StaffWorkspace, CustomerPortal,
 *   CustomerTicketDialog, CustomerArchive, useWorkspaceNavigation)
 * - Vendored ReUI primitives (src/components/reui/**)
 * - Deliberate render-time focus capture (src/components/ui/dialog.tsx::useReturnFocus)
 * - Ref-heavy canvas/media internals (image-markup-*, media-slides)
 * - Secondary dialogs/settings with try/finally or try-block bailouts
 */
const KNOWN_SKIPS = new Set([
  "src/components/account-dialogs.tsx::ChangePasswordForm",
  "src/components/account-dialogs.tsx::RecoveryCodePanel",
  "src/components/account-dialogs.tsx::TeamAdministration",
  "src/components/annotation-overlays.tsx::PinDetails",
  "src/components/auth-screens.tsx::ClerkSignIn",
  "src/components/auth-screens.tsx::CustomerJoinPage",
  "src/components/auth-screens.tsx::FixtureCustomerSignIn",
  "src/components/auth-screens.tsx::FixtureRecovery",
  "src/components/auth-screens.tsx::PendingInvitation",
  "src/components/camera-capture-dialog.tsx::CameraCaptureDialog",
  "src/components/image-markup-canvas.tsx::ImageMarkupCanvas",
  "src/components/image-markup-canvas.tsx::ImageMarkupPreview",
  "src/components/image-markup-editor.tsx::ImageMarkupEditor",
  "src/components/image-markup-wheel.ts::useWheelResize",
  "src/components/media-slides.tsx::ImageSlide",
  "src/components/media-slides.tsx::VideoSlide",
  "src/components/media-upload.tsx::MediaUploadField",
  "src/components/media-viewer.tsx::MediaViewer",
  "src/components/reui/cascader/cascader-async.tsx::useCascaderLoader",
  "src/components/reui/cascader/cascader-virtual.tsx::useCascaderVirtualizer",
  "src/components/reui/cascader/cascader.tsx::Cascader",
  "src/components/reui/filters/filters-editors.tsx::useFilterOptions",
  "src/components/reui/filters/filters.tsx::Filters",
  "src/components/ui/dialog.tsx::useReturnFocus",
  "src/features/line/capture-screenshot.tsx::CaptureScreenshot",
  "src/features/line/line-assistant.tsx::useLineAiTask",
  "src/features/line/line-capture.tsx::CaptureSwitch",
  "src/features/line/line-capture.tsx::IntakeDecision",
  "src/features/line/line-capture.tsx::IntakeRow",
  "src/features/line/line-task.ts::useTask",
  "src/features/operations/staff-health.tsx::JobDiagnostics",
  "src/features/routing/routing-settings.tsx::RoutingAvailability",
  "src/features/routing/routing-settings.tsx::RoutingSettingsForm",
  "src/features/routing/routing-suggestions.tsx::RoutingSuggestions",
  "src/features/shop/character-picker.tsx::CharacterPicker",
  "src/features/shop/shop-entry.tsx::ShopDialog",
  "src/features/t3/connect-t3-code.tsx::ConnectT3Code",
  "src/features/tickets/customer-portal.tsx::CustomerPortal",
  "src/features/tickets/customer-ticket-dialog.tsx::CustomerArchive",
  "src/features/tickets/customer-ticket-dialog.tsx::CustomerTicketDialog",
  "src/features/tickets/staff-workspace.tsx::StaffWorkspace",
  "src/features/tickets/use-workspace-navigation.ts::useWorkspaceNavigation",
]);

test("React Compiler compiles all core Ticket workspace code without unexpected skips", () => {
  const files = collectSourceFiles(path.join(repoRoot, "src"));
  const skipped = new Map<string, string[]>();
  const lost: string[] = [];
  let compiledCount = 0;

  for (const file of files) {
    const code = fs.readFileSync(file, "utf8");
    const rel = path.relative(repoRoot, file).split(path.sep).join("/");
    const output = babel.transformSync(code, {
      filename: file,
      babelrc: false,
      configFile: false,
      parserOpts: {
        sourceType: "module",
        plugins: file.endsWith(".tsx") ? ["typescript", "jsx"] : ["typescript"],
      },
      plugins: [
        [
          reactCompiler,
          {
            target: "19",
            logger: {
              logEvent(_filename: string | null, event: { kind: string; fnName?: string; fnLoc?: { start: { line: number } }; detail?: { category?: string; reason?: string; loc?: { start: { line: number } } } }) {
                if (event.kind === "CompileSuccess") {
                  compiledCount++;
                } else if (event.kind === "CompileError") {
                  const line = event.detail?.loc?.start.line ?? event.fnLoc?.start.line ?? 0;
                  const fn = event.fnName || enclosingFunctionName(code, line);
                  const key = `${rel}::${fn}`;
                  const reasons = skipped.get(key) ?? [];
                  reasons.push(`L${line} [${event.detail?.category ?? "Unknown"}] ${event.detail?.reason ?? "unknown"}`);
                  skipped.set(key, reasons);
                }
              },
            },
          },
        ],
      ],
    });
    lost.push(...lostFunctions(output?.code ?? "").map(name => `${rel}::${name}`));
  }

  assert.deepEqual(lost, [], `Write these as \`const name = () => …\`, or they are undefined at first:\n${lost.join("\n")}`);
  assert.ok(compiledCount > 400, `Expected >400 compiled functions, got ${compiledCount}`);

  const unexpected = [...skipped.entries()]
    .filter(([key]) => !KNOWN_SKIPS.has(key))
    .map(([key, reasons]) => `${key}: ${reasons.join("; ")}`);
  const stale = [...KNOWN_SKIPS].filter((key) => !skipped.has(key));

  assert.deepEqual(unexpected, [], `Unexpected React Compiler skips:\n${unexpected.join("\n")}`);
  assert.deepEqual(stale, [], `Stale KNOWN_SKIPS entries that now compile cleanly:\n${stale.join("\n")}`);
});
