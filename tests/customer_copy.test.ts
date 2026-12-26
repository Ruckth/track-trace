import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, relative, resolve } from "node:path";
import test from "node:test";
import ts from "typescript";
import { customerCopy } from "../src/lib/customer-copy";
import { translate, translations, type TranslationKey } from "../src/lib/i18n";

const root = resolve(import.meta.dirname, "..");
const forbidden = /ticket|ทิกเก็ต|ตั๋ว/i;
/** Other names for an issue that we do not use. */
const otherNames = /feedback|\breports?\b|\bcards?\b/i;
const languages = ["en", "th"] as const;
const keys = Object.keys(translations.en) as TranslationKey[];

/** Shared keys that mention Tickets and are only ever shown to staff. A customer screen needs an override instead. */
const STAFF_ONLY_KEYS: readonly TranslationKey[] = [
  // LINE intake review.
  "captureConflict", "captureCreate", "captureLink", "captureReference", "captureTargetMissing", "captureSavedTicket",
  // Staff alerts.
  "inboxIntake", "inboxNew",
  // The staff queue, board, table and search.
  "internalBoard", "queueTitle", "queueSkip", "liveArrival", "pendingMoveLimit",
  "archivedTicket", "movedTo", "dragTicket", "boardColumnCards", "boardStatusTabs", "ticketProgress",
  "detailPrevious", "detailNext",
  // Tags, urgency and asking a customer for a reply.
  "tagCreated", "tooManyTags", "urgencyScoreHint", "plannedTicketClosed", "questionSent", "threadResolved",
  // Operations health.
  "healthSuperseded", "healthPurge", "healthPurgeBlocked", "healthRepairRequired",
  // Project administration and hosted-page publishing.
  "noProjectsStaff", "pageLimit", "pageTemplateLimit",
];

const mentionsTicket = (key: TranslationKey) => languages.some(language => forbidden.test(translations[language][key] ?? ""));
const placeholders = (value: string) => (value.match(/{{\w+}}/g) ?? []).sort();

test("English and Thai customer copy override the same existing keys with the same placeholders", () => {
  assert.deepEqual(Object.keys(customerCopy.th).sort(), Object.keys(customerCopy.en).sort());
  for (const language of languages) for (const [key, value] of Object.entries(customerCopy[language])) {
    assert.ok(keys.includes(key as TranslationKey), `unknown key ${key}`);
    assert.ok(value.trim(), `empty ${language} copy for ${key}`);
    assert.deepEqual(placeholders(value), placeholders(translations[language][key as TranslationKey]), `placeholders of ${language} ${key}`);
  }
});

test("no string a customer can be given mentions a Ticket", () => {
  for (const language of languages) for (const key of keys) {
    if (STAFF_ONLY_KEYS.includes(key)) continue;
    assert.doesNotMatch(translate(language, key, {}, "customer"), forbidden, `${language} ${key}`);
    assert.doesNotMatch(translate(language, key, {}, "customer"), otherNames, `${language} ${key}`);
  }
});

test("every shared Ticket string has customer wording or is listed as staff only", () => {
  const unhandled = keys.filter(key => mentionsTicket(key) && !STAFF_ONLY_KEYS.includes(key) && !(key in customerCopy.en && key in customerCopy.th));
  assert.deepEqual(unhandled, []);
  // Stale: the key is gone, no longer mentions a Ticket, or has customer wording after all.
  const stale = STAFF_ONLY_KEYS.filter(key => !keys.includes(key) || !mentionsTicket(key) || key in customerCopy.en);
  assert.deepEqual(stale, []);
});

test("the customer audience falls back to shared strings and leaves staff wording alone", () => {
  assert.equal(translate("en", "newTicket", {}, "customer"), "New issue");
  assert.equal(translate("th", "yourTickets", {}, "customer"), "เรื่องที่แจ้ง");
  assert.equal(translate("en", "newTicket"), "New Ticket");
  assert.equal(translate("en", "signOut", {}, "customer"), translate("en", "signOut"));
  assert.equal(translate("en", "viewTicket", { ticket: "POS-0001" }, "customer"), "Open issue POS-0001");
  assert.deepEqual((["customerStateSent", "customerStateWorking", "customerStateYourTurn", "customerStateFixed"] as const)
    .map(key => translate("th", key, {}, "customer")), ["ส่งแล้ว", "ทีมกำลังดูแล", "รอคุณตอบ", "แก้ไขแล้ว"]);
});

/** Every source file the customer pages load, following static and lazy imports but not type-only ones. */
function customerSources() {
  const found = new Set<string>();
  const visit = (file: string) => {
    if (found.has(file)) return;
    found.add(file);
    const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
    const follow = (specifier: string) => {
      const base = specifier.startsWith("@/") ? resolve(root, "src", specifier.slice(2)) : specifier.startsWith(".") ? resolve(dirname(file), specifier) : null;
      const target = base && [base, `${base}.ts`, `${base}.tsx`, resolve(base, "index.ts")].find(path => /\.tsx?$/.test(path) && existsSync(path));
      // The staff workspace is its own lazy chunk; the router names it without customers ever loading it.
      if (target && target.startsWith(resolve(root, "src")) && !target.endsWith("app/staff-entry.tsx")) visit(target);
    };
    const walk = (node: ts.Node) => {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        const typeOnly = ts.isImportDeclaration(node) ? node.importClause?.phaseModifier === ts.SyntaxKind.TypeKeyword : node.isTypeOnly;
        if (!typeOnly && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) follow(node.moduleSpecifier.text);
      } else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && ts.isStringLiteral(node.arguments[0])) {
        follow(node.arguments[0].text);
      }
      ts.forEachChild(node, walk);
    };
    walk(source);
  };
  visit(resolve(root, "src/main.tsx"));
  visit(resolve(root, "src/app/customer-entry.tsx"));
  return [...found];
}

/** Files in that import graph whose Ticket wording customers never see. */
const STAFF_ONLY_FILES: readonly string[] = [
  // The shared string tables: covered key by key above.
  "src/lib/shared-copy.ts",
  // Copy for staff screens. Customer screens take only words without "Ticket" from them.
  "src/lib/staff-copy.ts",
  "src/lib/explorer-copy.ts",
  // Steps of a big Ticket show in the shared panel, for staff only.
  "src/lib/step-copy.ts",
  // Assignment, on the detail panel both roles open. The composer's own fields are in routing-field-copy.ts.
  "src/features/routing/routing-copy.ts",
];

/** Text that reads as words for people: not an identifier, selector, class name or URL parameter. */
const shown = (value: string) => {
  const text = value.replace(/{{\w+}}/g, "0");
  return /ทิกเก็ต|ตั๋ว/.test(text) || /(?<![-\w./#:=[])Tickets?(?![-\w=\]])/.test(text)
    || /(?<![-\w./#:=[?&])tickets?(?![-\w=\]:])/.test(text) && /\S\s+\S/.test(text);
};

function hardCodedTicketText(file: string, code: string) {
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true);
  const hits: string[] = [];
  const walk = (node: ts.Node) => {
    // Types, module names, styling and developer errors are never read by customers.
    if (ts.isTypeNode(node) || ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isJsxAttribute(node) && /^(className|id|data-.*)$/.test(node.name.getText(source))) return;
    if (ts.isCallExpression(node) && /^(cn|cva|console\.\w+)$/.test(node.expression.getText(source))) return;
    if (ts.isNewExpression(node) && node.expression.getText(source) === "Error") return;
    const text = ts.isJsxText(node) || ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node)
      ? node.text : null;
    if (text !== null && (shown(text) || ts.isJsxText(node) && /\btickets?\b/i.test(text))) {
      hits.push(`${file}:${source.getLineAndCharacterOfPosition(node.getStart()).line + 1} ${text.trim()}`);
    }
    ts.forEachChild(node, walk);
  };
  walk(source);
  return hits;
}

test("the source scan catches hard-coded Ticket text and ignores identifiers", () => {
  const caught = [
    "const a = <p>Your Ticket was saved</p>;", "const b = <button aria-label=\"Open ticket\" />;",
    "toast.success(`${n} Ticket archived`);", "const c = language === \"th\" ? \"ดู Ticket\" : \"View\";", "const d = <h1 title={\"Tickets\"}>x</h1>;",
  ];
  for (const code of caught) assert.equal(hardCodedTicketText("x.tsx", code).length, 1, code);
  const ignored = [
    "const a = <div className=\"ticket-surface divide-y\" id=\"customer-ticket-title\" />;", "params.set(\"ticket\", id);",
    "document.querySelector(`button[data-ticket-id=\"${id}\"]`);", "const k = t(\"viewTicket\", { ticket: label });",
  ];
  for (const code of ignored) assert.deepEqual(hardCodedTicketText("x.tsx", code), [], code);
});

test("no customer-rendered source file hard-codes a Ticket string", () => {
  const files = customerSources().map(file => relative(root, file));
  for (const expected of ["src/features/tickets/customer-portal.tsx", "src/features/tickets/ticket-composer.tsx", "src/components/auth-screens.tsx"]) {
    assert.ok(files.includes(expected), `${expected} is missing from the customer import graph`);
  }
  const hits = files.flatMap(file => ({ file, hits: hardCodedTicketText(file, readFileSync(resolve(root, file), "utf8")) }));
  assert.deepEqual(hits.filter(item => !STAFF_ONLY_FILES.includes(item.file)).flatMap(item => item.hits), []);
  assert.deepEqual(STAFF_ONLY_FILES.filter(file => !hits.some(item => item.file === file && item.hits.length)), [], "stale file exemption");
});
