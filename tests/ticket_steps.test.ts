import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parseTicketArgs } from "../scripts/ticket/cli";
import { readStepCode } from "../scripts/ticket/step-code";
import { readPlanFile, stepsOutput } from "../scripts/ticket/steps";
import type { TicketSteps } from "../scripts/ticket/remote";
import { hasSecret, isPrivateCodePath } from "../shared/step-code";
import { agentMayChange, countSteps, NO_STEPS, parsePlanFile, parseStepUpdates, resolveStepTarget, STARTER_KINDS, STEP_LIMITS,
  STEP_STATES, stepKey, uniqueStepKey, validateKinds, type StepState } from "../shared/ticket-steps";

const failure = (code: string, detail?: RegExp) => (error: unknown) => {
  const data = (error as { data?: { code: string; detail?: string } }).data;
  assert.equal(data?.code, code);
  if (detail) assert.match(data?.detail ?? "", detail);
  return true;
};
const cliFailure = (code: string, message?: RegExp) => (error: unknown) => {
  assert.equal((error as { code: string }).code, code);
  if (message) assert.match((error as Error).message, message);
  return true;
};

test("a plan file names kinds, their steps, their parts and what each part skips", () => {
  const plan = parsePlanFile({
    screens: { parts: { "Split bill": [], Receipt: ["Design"] } },
    server: { steps: ["Plan", "Move data"], parts: ["Payments", "Server"] },
    "คู่มือ": { steps: ["เขียน"], parts: ["ใบเสร็จ"] },
  });
  assert.deepEqual(plan.kinds[0], STARTER_KINDS[0]);
  assert.deepEqual(plan.kinds[1], { key: "server", name: "Server", steps: [{ key: "plan", name: "Plan" }, { key: "move-data", name: "Move data" }] });
  assert.deepEqual(plan.parts.map(part => [part.key, part.kind, part.skip]), [
    ["split-bill", "screens", []], ["receipt", "screens", ["design"]], ["payments", "server", []],
    // A part never shares a word with a kind, so updates stay unambiguous.
    ["server-2", "server", []], ["ใบเสร็จ", "คู่มือ", []],
  ]);
});

test("a plan file with a mistake says what to fix", () => {
  const screens = (entry: object) => ({ screens: entry });
  for (const value of [null, [], {}, "x", { screens: [] }, screens({}), screens({ parts: "x" }), screens({ parts: { A: "x" } }), { odd: { parts: ["A"] } }]) {
    assert.throws(() => parsePlanFile(value), failure("STEP_PLAN_INVALID"));
  }
  assert.throws(() => parsePlanFile(screens({ parts: ["A"], step: [] })), failure("STEP_PLAN_INVALID", /unknown field "step"/));
  assert.throws(() => parsePlanFile(screens({ parts: { A: ["Desing"] } })), failure("STEP_NOT_FOUND", /Did you mean "Design"\?/));
  assert.throws(() => parsePlanFile(screens({ parts: { A: STARTER_KINDS[0].steps.map(step => step.name) } })), failure("STEP_PLAN_INVALID", /skips every step/));
  assert.throws(() => parsePlanFile(screens({ parts: ["Receipt", "receipt"] })), failure("STEP_PLAN_INVALID", /Two parts/));
  assert.throws(() => parsePlanFile(screens({ parts: [" "] })), failure("STEP_NAME_INVALID"));
  assert.throws(() => parsePlanFile(screens({ parts: ["x".repeat(STEP_LIMITS.name + 1)] })), failure("STEP_NAME_INVALID"));
  assert.throws(() => parsePlanFile(screens({ parts: Array.from({ length: STEP_LIMITS.parts + 1 }, (_, i) => `Part ${i}`) })), failure("STEP_PLAN_INVALID", /60 parts/));
  assert.throws(() => parsePlanFile({ all: { steps: ["Do"], parts: ["A"] } }), failure("STEP_PLAN_INVALID"));
  assert.throws(() => validateKinds([{ key: "a", name: "A", steps: [{ key: "do", name: "Do" }, { key: "do", name: "do" }] }]), failure("STEP_PLAN_INVALID", /same name/));
});

test("part words are short, stable and unique", () => {
  assert.equal(stepKey("  Split  bill! "), "split-bill");
  assert.equal(stepKey("***"), "");
  assert.equal(uniqueStepKey("", []), "part");
  assert.equal(uniqueStepKey("all", []), "all-2");
  assert.equal(uniqueStepKey("a", ["a", "a-2"]), "a-3");
});

test("updates read as target=state and suggest the nearest word", () => {
  assert.deepEqual(parseStepUpdates(["Screens.Design=Done", "receipt.test=to-check", "all=in progress", "x=to-do"]), [
    { target: "screens.design", state: "done" }, { target: "receipt.test", state: "check" }, { target: "all", state: "in_progress" }, { target: "x", state: "todo" },
  ]);
  assert.throws(() => parseStepUpdates(["receipt.test=dnoe"]), failure("STEP_STATE_INVALID", /Did you mean "done"\?/));
  assert.throws(() => parseStepUpdates(["receipt.test"]), failure("STEP_UPDATE_INVALID"));
  assert.throws(() => parseStepUpdates(["=done"]), failure("STEP_UPDATE_INVALID"));

  const plan = parsePlanFile({ screens: { parts: ["Receipt", "Split bill"] }, server: { parts: ["Payments"] } });
  const names = (target: string) => resolveStepTarget(plan, target).steps.map(step => `${step.part}.${step.step}`);
  assert.deepEqual(names("receipt.test"), ["receipt.test"]);
  assert.equal(resolveStepTarget(plan, "receipt.test").single, true);
  assert.deepEqual(names("screens.design"), ["receipt.design", "split-bill.design"]);
  assert.equal(resolveStepTarget(plan, "screens.design").single, false);
  assert.equal(names("receipt").length, 5);
  assert.equal(names("all").length, 15);
  assert.deepEqual(names("all.move"), ["payments.move"]);
  assert.throws(() => names("recipt.test"), failure("STEP_NOT_FOUND", /Did you mean "receipt.test"\?/));
  assert.throws(() => names("receipt.tset"), failure("STEP_NOT_FOUND", /Did you mean "receipt.test"\?/));
  assert.throws(() => names("receipt.move"), failure("STEP_NOT_FOUND"));
});

test("an agent never approves, skips or silently closes a question", () => {
  const allowed = (from: StepState, single: boolean) => STEP_STATES.filter(to => {
    try { return agentMayChange(from, to, single); } catch { return false; }
  });
  assert.deepEqual(allowed("todo", true), ["in_progress", "check", "stuck", "done"]);
  assert.deepEqual(allowed("check", true), ["todo", "in_progress", "stuck"]);
  assert.deepEqual(allowed("stuck", true), ["todo", "in_progress", "check"]);
  assert.deepEqual(allowed("skip", true), []);
  // A group change only moves work that has not reached staff.
  assert.deepEqual(allowed("todo", false), ["in_progress", "check", "done"]);
  for (const from of ["check", "stuck", "done", "skip"] as const) assert.deepEqual(allowed(from, false), []);
  assert.throws(() => agentMayChange("check", "done", true), failure("STEP_NEEDS_CHECK"));
  assert.throws(() => agentMayChange("stuck", "done", true), failure("STEP_NEEDS_ANSWER"));
  assert.throws(() => agentMayChange("todo", "skip", true), failure("STEP_SKIP_STAFF_ONLY"));
});

test("skipped steps are counted nowhere", () => {
  const counts = countSteps([{ state: "done" }, { state: "skip" }, { state: "todo" }]);
  assert.deepEqual(counts, { ...NO_STEPS, done: 1, todo: 1 });
  assert.deepEqual(countSteps([{ state: "done" }, { state: "todo" }], counts, -1), NO_STEPS);
});

test("ticket steps parses reads, plans and updates", () => {
  const ref = { projectKey: "TKT", ticketNumber: 7 };
  assert.deepEqual(parseTicketArgs(["steps", "TKT-0007"]), { kind: "steps", deployment: "dev", ref, open: false });
  assert.deepEqual(parseTicketArgs(["steps", "TKT-0007", "--open"]), { kind: "steps", deployment: "dev", ref, open: true });
  assert.deepEqual(parseTicketArgs(["steps", "TKT-0007", "--plan", "steps.json", "--request-id", "r1"]), { kind: "steps", deployment: "dev", ref, open: false, plan: "steps.json", requestId: "r1" });
  assert.deepEqual(parseTicketArgs(["steps", "TKT-0007", "screens.design=done", "totals=in_progress"]), {
    kind: "steps", deployment: "dev", ref, open: false,
    change: { updates: [{ target: "screens.design", state: "done" }, { target: "totals", state: "in_progress" }] },
  });
  assert.deepEqual(parseTicketArgs(["steps", "TKT-0007", "totals.build=stuck", "--ask", "Is tax inside?", "--choices", "Inside, On top,"]), {
    kind: "steps", deployment: "dev", ref, open: false,
    change: { updates: [{ target: "totals.build", state: "stuck" }], question: "Is tax inside?", choices: ["Inside", "On top"] },
  });
  assert.deepEqual(parseTicketArgs(["steps", "TKT-0007", "a.test=check", "--code", "a.ts:1", "--code", "b.ts:2-3"]), {
    kind: "steps", deployment: "dev", ref, open: false, code: ["a.ts:1", "b.ts:2-3"], change: { updates: [{ target: "a.test", state: "check" }] },
  });
  assert.throws(() => parseTicketArgs(["steps", "TKT-0007", "--code", "a.ts:1"]), cliFailure("STEPS_TARGET_REQUIRED"));
  assert.throws(() => parseTicketArgs(["steps", "TKT-0007", "a=done", "--plan", "x"]), cliFailure("STEPS_ONE_CHANGE"));
  assert.throws(() => parseTicketArgs(["steps", "TKT-0007", "--say", "x"]), cliFailure("STEPS_TARGET_REQUIRED"));
  assert.throws(() => parseTicketArgs(["steps", "TKT-0007", "a=dnoe"]), cliFailure("STEP_STATE_INVALID", /Did you mean "done"/));
});

test("a plan file that cannot be read or parsed is an input error", async () => {
  const dir = mkdtempSync(join(tmpdir(), "ticket-steps-"));
  try {
    const path = join(dir, "steps.json");
    await assert.rejects(readPlanFile(path), cliFailure("PLAN_FILE_UNREADABLE"));
    writeFileSync(path, "{ nope");
    await assert.rejects(readPlanFile(path), cliFailure("PLAN_FILE_INVALID"));
    writeFileSync(path, "{}");
    await assert.rejects(readPlanFile(path), cliFailure("STEP_PLAN_INVALID", /Expected/));
    writeFileSync(path, JSON.stringify({ screens: { parts: ["Receipt"] } }));
    assert.equal((await readPlanFile(path)).parts[0].key, "receipt");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("output stays short and puts what staff said first", () => {
  const step = (key: string, state: StepState, words = {}) => ({ key, state, revision: 0, updatedAt: 0, ...words });
  const steps = [step("design", "done"), step("build", "todo"), step("thai", "in_progress"), step("test", "in_progress", { note: "Bigger total" }), step("live", "stuck", { question: "When?", withCustomer: true })];
  const read = (approvedAt: number | null, rows = steps): TicketSteps => ({ ticket: "TKT-0007", title: "T", status: "in_progress", plan: {
    revision: 1, approvedAt, kinds: [], counts: countSteps(rows), total: rows.length, parts: [{ key: "receipt", name: "Receipt", kind: "screens", steps: rows }] } });
  assert.deepEqual(stepsOutput("dev", read(1), { open: true }), {
    ok: true, deployment: "dev", ticket: "TKT-0007", title: "T", approved: true, done: 1, total: 5, check: 0, stuck: 1,
    open: [{ step: "receipt.test", state: "in_progress", sentBack: "Bigger total" }, { step: "receipt.thai", state: "in_progress" },
      { step: "receipt.build", state: "todo" }, { step: "receipt.live", state: "stuck", question: "When?", waitingFor: "customer" }],
  });
  const all = stepsOutput("dev", read(null), { open: false });
  assert.equal(all.next, "Waiting for staff to approve the plan.");
  assert.deepEqual("parts" in all && all.parts?.receipt, { name: "Receipt", kind: "screens", steps: { design: "done", build: "todo", thai: "in_progress", test: "in_progress", live: "stuck" } });
  const updated = stepsOutput("dev", read(1), { open: false, changed: 2, requestId: "r1" });
  assert.equal("parts" in updated, false);
  assert.deepEqual([updated.changed, updated.requestId], [2, "r1"]);
  assert.match(stepsOutput("dev", { ticket: "TKT-0007", title: "T", status: "new", plan: null }, { open: false }).next!, /--plan/);
  assert.match(stepsOutput("dev", read(1, [step("design", "done")]), { open: false }).next!, /Staff resolve/);
});

test("--code copies the named lines with a little around them, never private or ignored files", async () => {
  const root = mkdtempSync(join(tmpdir(), "step-code-"));
  try {
    const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { stdio: "ignore" });
    git("init", "-q");
    git("config", "remote.origin.url", "https://example.test/shop/receipts.git");
    mkdirSync(join(root, "src"));
    writeFileSync(join(root, "src/receipt.tsx"), Array.from({ length: 200 }, (_, index) => `line ${index + 1}`).join("\n"));
    writeFileSync(join(root, ".gitignore"), "dist\n");
    mkdirSync(join(root, "dist"));
    writeFileSync(join(root, "dist/out.js"), "built");
    writeFileSync(join(root, ".env.local"), "KEY=1");
    writeFileSync(join(root, "src/keys.ts"), `export const apiKey = "${"k3y".repeat(8)}";`);
    symlinkSync(join(root, ".env.local"), join(root, "src/link.ts"));
    const file = join(root, "src/receipt.tsx");
    assert.deepEqual(await readStepCode(`${file}:7`), { kind: "code", repo: "receipts", path: "src/receipt.tsx", start: 4, from: 7, to: 7,
      text: ["line 4", "line 5", "line 6", "line 7", "line 8", "line 9", "line 10"].join("\n") });
    const long = await readStepCode(`${file}:1-60`);
    assert.equal(long.text.split("\n").length, 60);
    for (const [spec, code] of [
      [`${file}:1-61`, "STEP_CODE_TOO_LONG"], [`${file}:190-201`, "STEP_CODE_INVALID"], [`${file}:9-3`, "STEP_CODE_INVALID"], [file, "STEP_CODE_INVALID"],
      [`${join(root, "src/none.ts")}:1`, "STEP_CODE_UNREADABLE"], [`${join(root, "dist/out.js")}:1`, "STEP_CODE_PRIVATE"],
      [`${join(root, ".env.local")}:1`, "STEP_CODE_PRIVATE"], [`${join(root, "src/keys.ts")}:1`, "STEP_CODE_PRIVATE"], [`${join(root, "src/link.ts")}:1`, "STEP_CODE_PRIVATE"],
    ] as const) await assert.rejects(readStepCode(spec), cliFailure(code), spec);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test("private files and keys are recognised, ordinary code is not", () => {
  for (const path of [".env", "app/.env.production", "certs/site.pem", ".git/config", "id_ed25519", "config/credentials.json"]) assert.ok(isPrivateCodePath(path), path);
  for (const path of ["src/env.ts", "src/key-map.ts", "docs/secret-santa.md", "src/tokens/list.tsx"]) assert.ok(!isPrivateCodePath(path), path);
  for (const path of ["docker/prod.env", "service-account.json", "infra/prod.tfvars", ".git-credentials"]) assert.ok(isPrivateCodePath(path), path);
  // Made up, and joined here so no scanner takes them for real ones.
  const key = "a1b2c3d4e5f6";
  for (const [text, path] of [[`new Stripe("sk_${"live"}_${key}")`, "a.ts"], [`POSTGRES_PASSWORD=${key}`, "compose.txt"], [`  export CLERK_SECRET_KEY=${key}`, "run.sh"],
    [`AWS_SECRET_ACCESS_KEY = "${key}"`, "a.ts"], [`"clientSecretValue": "${key}"`, "a.json"], [`postgres://user:${key}@db.local/x`, "a.ts"],
    [`prod:happy-otter-1|${key.repeat(2)}`, "a.ts"], [`password: ${key}`, "app.yml"], [`db.password=${key}`, "app.properties"]] as const) assert.ok(hasSecret(text, path), text);
  for (const [text, path] of [["const token = useAccessToken();", "a.ts"], ["PASSWORD=$DB_PASSWORD", "run.sh"], ["password: ${{ secrets.DB_PASSWORD }}", "ci.yml"], ["tokenCount: 12", "a.ts"],
    ['type TokenState = "expired" | "active";', "a.ts"], ["<Input type=\"password\" value={password} />", "a.tsx"], ["https://example.com:8080/a@b", "a.md"], ["keyboard: arrows", "a.yml"], ['passwordLabel: "Password"', "a.ts"]] as const) assert.ok(!hasSecret(text, path), text);
  assert.ok(hasSecret("-----BEGIN PRIVATE KEY-----") && hasSecret(`password: "${"x9".repeat(10)}"`));
  assert.ok(!hasSecret('const token = await readToken();') && !hasSecret('label: "Password"') && !hasSecret('token: "short"'));
});
