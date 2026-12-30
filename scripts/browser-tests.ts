import { once } from "node:events";
import { writeFileSync } from "node:fs";
import { spawn, type ChildProcess } from "node:child_process";
import { loadPorts } from "./worktree-ports.mjs";
import { updateManifest } from "./browser-evidence";

const ports = loadPorts();
const cloud = `http://127.0.0.1:${ports.CONVEX_CLOUD_PORT}`;
const baseURL = `http://127.0.0.1:${ports.VITE_PORT}`;
const children: ChildProcess[] = [];
const env = { ...process.env, TICKET_DEPLOYMENT_MODE: "legacy", VITE_CONVEX_URL: cloud, CONVEX_URL: cloud, VITE_LOCAL_FIXTURE_SIGN_IN: "true",
  VITE_PILOT_PRIVACY_NOTICE_EN: "https://privacy.example.test/en", VITE_PILOT_PRIVACY_NOTICE_TH: "https://privacy.example.test/th",
  VITE_CONVEX_SITE_URL: `http://127.0.0.1:${ports.CONVEX_SITE_PORT}`, BROWSER_BASE_URL: baseURL, REMEMBER_SECONDS: "1" };
function start(args: string[]) {
  const child = spawn("pnpm", ["exec", ...args], { env, stdio: "inherit", detached: true });
  children.push(child);
  return child;
}
function cleanup() {
  for (const child of children) if (child.pid) {
    try { process.kill(-child.pid, "SIGTERM"); } catch { /* Already exited. */ }
  }
}
for (const signal of ["SIGTERM", "SIGINT"] as const) process.on(signal, () => { cleanup(); process.exit(1); });
async function ready(url: string, expected: number) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (children.some(child => child.exitCode !== null)) throw new Error("Local test server exited before readiness");
    try { if ((await fetch(url)).status === expected) return; } catch { /* Starting. */ }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`Local test server did not become ready: ${url}`);
}
/** Runs one child to completion as a labelled stage and returns its exit code. */
async function run(name: string, args: string[]) {
  const started = Date.now();
  const child = start(args);
  // A hung suite (for example an unclosed browser) fails the stage instead of the whole job timing out.
  // A suite takes up to 18 minutes in CI, and half as long again on a slow runner.
  const limit = Number(process.env.BROWSER_STAGE_TIMEOUT_MS ?? 32 * 60_000);
  const timer = setTimeout(() => { console.error(`Stage ${name} exceeded ${limit} ms; stopping it.`); if (child.pid) try { process.kill(-child.pid, "SIGTERM"); } catch { /* Exited. */ } }, limit);
  const code = await new Promise<number>(resolve => child.on("exit", (status, signal) => resolve(status ?? (signal ? 124 : 1))));
  clearTimeout(timer);
  updateManifest(manifest => { manifest.stages.push({ name, exitCode: code, durationMs: Date.now() - started }); });
  return code;
}
async function main() {
  const suite = process.env.BROWSER_SUITE ?? "workflows";
  try {
    const started = Date.now();
    start(["vite", "--host", "127.0.0.1"]);
    start(["node", "scripts/local-worker.mjs", "app"]);
    start(["node", "scripts/local-worker.mjs", "pages"]);
    let readiness = 1;
    try { await Promise.all([ready(baseURL, 200), // The Workers answer, and know nothing about this address.
      ready(`http://127.0.0.1:${ports.UPLOAD_API_PORT}/files`, 404),
      ready(`http://127.0.0.1:${ports.PAGE_FILES_PORT}/`, 404)]); readiness = 0; }
    finally { updateManifest(manifest => { manifest.stages.push({ name: "servers-ready", exitCode: readiness, durationMs: Date.now() - started }); }); }
    if (suite === "explore") process.exitCode = await run("explore", ["tsx", "--tsconfig", "tsconfig.test.json", "tests/browser/explore-draft.ts"]);
    else {
      const grep = process.env.BROWSER_GREP;
      // Four groups, so that none passes 25 minutes in CI. The composer group also has the smaller suites
      // and Explorer, the chat group the component gallery. `customers` is what customers and staff tell each
      // other: LINE, closing, news, reports, prices and notes. Add a new file to the shorter one of the last two.
      const customerQueue = "tests/browser/customer-queue.test.ts";
      // These run after the other suites: they add Projects of their own.
      const customerQuestions = "tests/browser/customer-questions.test.ts";
      const ownerSetup = "tests/browser/owner-setup.test.ts";
      const files = suite === "customer-queue" ? [customerQueue, customerQuestions] : [
        ...(suite === "workflows" || suite === "chat" ? ["tests/browser/customer-chat.test.ts", "tests/browser/chat-camera.test.ts", "tests/browser/gallery.test.ts"] : []),
        ...(suite === "workflows" || suite === "composer" ? [
          "tests/browser/workflows-composer.test.ts",
          "tests/browser/composer-sending.test.ts",
          "tests/browser/accessibility.test.ts",
          "tests/browser/routing.test.ts",
          "tests/browser/components.test.ts",
          "tests/browser/first-screen.test.ts",
          "tests/browser/encoders.test.ts",
          "tests/browser/page-templates.test.ts",
          "tests/browser/page-plans.test.ts",
          "tests/browser/page-parts.test.ts",
          "tests/browser/page-checks.test.ts",
          "tests/browser/page-worker.test.ts",
          "tests/browser/page-tools.test.ts",
        ] : []),
        // One file a line, so that branches which each add one do not meet.
        ...(suite === "workflows" || suite === "customers" ? [
          "tests/browser/customers.test.ts",
          "tests/browser/closing.test.ts",
          "tests/browser/again.test.ts",
          "tests/browser/answer-screen.test.ts",
          "tests/browser/line.test.ts",
          "tests/browser/line-notices.test.ts",
          "tests/browser/line-answers.test.ts",
          "tests/browser/line-team.test.ts",
          "tests/browser/chat-pictures.test.ts",
          "tests/browser/guides.test.ts",
          "tests/browser/monthly-report.test.ts",
          "tests/browser/news.test.ts",
          "tests/browser/requests.test.ts",
          "tests/browser/same.test.ts",
          "tests/browser/staff-screens.test.ts",
          "tests/browser/team-notes.test.ts",
        ] : []),
        ...(suite === "workflows" || suite === "workspace" ? [
          "tests/browser/workflows.test.ts",
          "tests/browser/staff-questions.test.ts",
          "tests/browser/steps.test.ts",
          "tests/browser/ticket-key.test.ts",
          "tests/browser/ticket-pages.test.ts",
          customerQueue,
          customerQuestions,
          "tests/browser/app-look.test.ts",
          "tests/browser/staff-queue.test.ts",
          "tests/browser/planned.test.ts",
          "tests/browser/push.test.ts",
          ownerSetup,
        ] : []),
        // Before/after screenshots of real routes run only when a label is given.
        ...(suite !== "workspace" && suite !== "customers" && suite !== "chat" && process.env.EVIDENCE_LABEL ? ["tests/browser/evidence.test.ts"] : []),
      ];
      const workflows = await run("workflows", ["tsx", "--tsconfig", "tsconfig.test.json", "--test", "--test-concurrency=1",
        ...(grep ? [`--test-name-pattern=${grep}`] : []), ...files]);
      // Run Explorer even if the workflow tests failed so both produce evidence.
      const explorer = !grep && (suite === "workflows" || suite === "composer") ? await run("explorer", ["tsx", "tests/browser/explorer-check.mjs"]) : 0;
      process.exitCode = workflows || explorer;
    }
  } finally {
    cleanup();
    await Promise.all(children.map(child => child.exitCode !== null || child.signalCode !== null ? Promise.resolve() : once(child, "exit")));
    if (process.env.BROWSER_RESULT_FILE) writeFileSync(process.env.BROWSER_RESULT_FILE, JSON.stringify({ exitCode: process.exitCode ?? 1 }));
  }
}
void main().catch(error => { console.error(error); process.exitCode = 1; });
