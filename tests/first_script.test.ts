import assert from "node:assert/strict";
import test from "node:test";
import type { Rollup } from "vite";
import { firstFiles } from "../scripts/first-files";
import { headStartParts } from "../src/app/first-files";
import { startCopy } from "../src/app/start-copy";
import { preloadPlan } from "../src/app/workspace-plan";
import { translate } from "../src/lib/i18n";

test("the first script words its pending and failure screens like the app", () => {
  for (const language of ["en", "th"] as const) for (const key of ["checkingSession", "appError", "appErrorDescription", "reload"] as const) {
    for (const audience of ["staff", "customer"] as const) assert.equal(startCopy[language][key], translate(language, key, {}, audience), `${audience} ${language} ${key}`);
  }
});

const chunk = (fileName: string, module: string, imports: string[] = []) => [fileName, { type: "chunk", fileName, imports, moduleIds: [`/repo/${module}`] }] as const;
const build = (...entries: (readonly [string, object])[]) => Object.fromEntries(entries) as unknown as Rollup.OutputBundle;
const parts = [
  chunk("staff.js", "src/app/staff-entry.tsx", ["app.js", "shared.js"]),
  chunk("customer.js", "src/app/customer-entry.tsx", ["app.js", "shared.js"]),
  chunk("board.js", "src/components/staff-board.tsx", ["staff.js", "drag.js"]),
  chunk("ticket.js", "src/features/tickets/ticket-detail-content.tsx", ["shared.js", "main.js"]),
  chunk("answer.js", "src/features/questions/answer-view.tsx"),
  chunk("shared.js", "src/app/session-boundary.tsx", ["vendor.js"]),
  chunk("drag.js", "node_modules/drag.js"),
  chunk("vendor.js", "node_modules/convex.js"),
];

test("the page names each part's files once, without what the first script and the app already load", () => {
  const bundle = build(chunk("main.js", "src/main.tsx", ["vendor.js"]), chunk("app.js", "src/app/app.tsx", ["main.js", "icons.js"]), chunk("icons.js", "node_modules/icons.js"), ...parts,
    ["style.css", { type: "asset", fileName: "style.css" }]);
  assert.deepEqual(firstFiles(bundle), {
    app: ["/app.js", "/icons.js"],
    parts: {
      staff: ["/staff.js", "/shared.js"],
      customer: ["/customer.js", "/shared.js"],
      board: ["/board.js", "/staff.js", "/shared.js", "/drag.js"],
      ticket: ["/ticket.js", "/shared.js"],
      answer: ["/answer.js"],
    },
  });
});

test("a renamed part fails the build instead of silently losing its head start", () => {
  assert.throws(() => firstFiles(build(chunk("main.js", "src/main.tsx"), ...parts)), /no chunk with src\/app\/app\.tsx/);
});

test("the board downloads early only when nothing opens over it", () => {
  const early = (search: string) => headStartParts(preloadPlan("/staff", search, false)!);
  // Staff who have chosen no view open on Today, which needs no Board.
  assert.deepEqual(early("?project=POS"), ["staff"]);
  assert.deepEqual(early("?project=POS&view=board"), ["staff", "board"]);
  assert.deepEqual(early("?project=POS&ticket=POS-0001"), ["staff", "ticket"]);
  assert.deepEqual(early("?view=table&ticket=POS-0001"), ["staff", "ticket"]);
  assert.deepEqual(headStartParts(preloadPlan("/customer", "?ticket=POS-0001&ask=k57", false)!), ["customer", "answer"]);
});
