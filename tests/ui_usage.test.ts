import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

// Screens use the shared components in src/components/ui instead of restyling
// raw elements. The limits only go down: when a change removes a use, lower the
// number here. When this test fails upwards, use the named component instead.
const root = path.resolve(import.meta.dirname, "..");
const rules: { name: string; pattern: RegExp; limit: number; instead: string }[] = [
  { name: "fixed touch heights", pattern: /(?<![\w-])(?:min-h|h|size|min-w)-11(?![\w-])/g, limit: 0, instead: "min-h-control or size-control, which are 44 px on phones and touch and compact with a mouse" },
  { name: "native title on Button", pattern: /<(?:Icon)?Button\b(?:[^>"{]|"[^"]*"|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})*?\stitle=/g, limit: 0, instead: "the hint prop or IconButton" },
  { name: "raw select", pattern: /<select\b/g, limit: 0, instead: "Select" },
  { name: "hand-placed spinner", pattern: /animate-spin/g, limit: 0, instead: "Button busy, Spinner or Loading" },
  { name: "raw palette color", pattern: /(?<![\w-])(?:text|bg|border|ring|fill|stroke|from|to|via)-(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)-\d{2,3}/g, limit: 0, instead: "a tone token such as text-tone-amber" },
  { name: "text under 12 px", pattern: /text-\[(?:0\.\d+rem|[0-9](?:\.\d+)?px|1[01](?:\.\d+)?px)\]/g, limit: 0, instead: "text-xs" },
  { name: "browser confirm", pattern: /window\.confirm\(/g, limit: 0, instead: "AlertDialog or useConfirm" },
  // The two left are the picture pickers in the Shop.
  { name: "raw checkbox or radio", pattern: /<input\b(?:[^>"{]|"[^"]*"|\{(?:[^{}]|\{(?:[^{}]|\{[^{}]*\})*\})*\})*?\stype="(?:checkbox|radio)"/g, limit: 2, instead: "Choice" },
  { name: "hand-built surface", pattern: /(?<![\w-])aurora-(?:panel|inset)(?![\w-])/g, limit: 0, instead: "Surface" },
  { name: "raw details", pattern: /<details\b/g, limit: 0, instead: "Disclosure" },
];

function screens(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return /components\/(?:ui|reui)$/.test(full.split(path.sep).join("/")) ? [] : screens(full);
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  }).sort();
}

const sources = screens(path.join(root, "src")).map(file => ({ file: path.relative(root, file), code: fs.readFileSync(file, "utf8") }));

for (const rule of rules) test(`screens: ${rule.name} stays at ${rule.limit}`, () => {
  const uses = sources.flatMap(({ file, code }) => [...code.matchAll(rule.pattern)].map(match => `${file}:${code.slice(0, match.index).split("\n").length}`));
  assert.ok(uses.length <= rule.limit, `${uses.length} uses, limit ${rule.limit}. Use ${rule.instead}.\n${uses.join("\n")}`);
  assert.ok(uses.length >= rule.limit, `Only ${uses.length} uses left. Lower the limit from ${rule.limit} so they cannot return.`);
});
