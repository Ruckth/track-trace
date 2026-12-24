#!/usr/bin/env node
// Writes the generated files of the template pages: the browser code, the styles
// and the icons, as text the server and the command can put into a page.
//   pnpm pages:build
// tests/page_templates.test.ts builds them again and fails when they are old.
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { transform } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const folder = path.join(root, "shared/page-templates");
/** The oldest phones we support: iOS 16.4 and Chrome 111. */
const target = ["chrome111", "safari16.4", "firefox114"];
/** Each file stands after the ones it uses. `boot` starts the page, so it is last. */
const CLIENT_ORDER = ["core", "deeds", "stage", "player", "cam", "help", "apps", "tasks", "pairs", "heat", "numbers", "choices", "design", "merge", "flow", "stages", "sums", "money", "boot"];
const HEADER = "// Written by scripts/pages/build-client.mjs. Run `pnpm pages:build` after a change; do not edit.\n";

const read = (...parts) => readFileSync(path.join(folder, ...parts), "utf8");
const record = (name, type, entries) => `export type ${type} = ${entries.map(([key]) => JSON.stringify(key)).join(" | ")};\nexport const ${name}: Record<${type}, string> = {\n${entries.map(([key, text]) => `  ${JSON.stringify(key)}: ${JSON.stringify(text)},\n`).join("")}};\n`;

/**
 * The files share one function scope in the page, so imports between them only
 * need to go away. Names at the top stay as they are; everything inside a
 * function gets short names.
 */
async function client() {
  const files = readdirSync(path.join(folder, "client")).filter(file => file.endsWith(".ts")).map(file => file.slice(0, -3)).sort();
  if (files.join() !== [...CLIENT_ORDER].sort().join()) throw new Error(`CLIENT_ORDER does not match shared/page-templates/client: ${files.join(", ")}`);
  const seen = new Map();
  return Promise.all(CLIENT_ORDER.map(async name => {
    const source = read("client", `${name}.ts`)
      .replace(/^import type [^;]*;\n/gm, "")
      .replace(/^import \{[^}]*\} from "\.\/([a-z-]+)";\n/gm, (_line, from) => {
        if (CLIENT_ORDER.indexOf(from) >= CLIENT_ORDER.indexOf(name)) throw new Error(`${name}.ts imports ${from}.ts, which comes later`);
        return "";
      })
      .replace(/^export type \{[^}]*\};\n/gm, "")
      .replace(/^export (?=(async )?(const|function|type|class)\b)/gm, "");
    if (/^(import|export)\b/m.test(source)) throw new Error(`${name}.ts has an import or export the page script cannot use`);
    for (const [, top] of source.matchAll(/^(?:async )?(?:const|let|function|class) ([\w$]+)/gm)) {
      if (seen.has(top)) throw new Error(`"${top}" is in ${seen.get(top)}.ts and in ${name}.ts`);
      seen.set(top, name);
    }
    const { code } = await transform(source, { loader: "ts", target, minify: true });
    return [name, code.replace(/<\/script/gi, "<\\/script").trim()];
  }));
}

/** `light-dark(a, b)` in a `:root` rule becomes two rules, because it needs iOS 17.5. */
function splitColours(name, css) {
  const dark = [];
  const light = css.replace(/:root\{([^}]*)\}/g, (_rule, body) => `:root{${body.replace(/(--[\w-]+):light-dark\(((?:[^()]|\([^()]*\))*),((?:[^()]|\([^()]*\))*)\)/g, (_pair, key, day, night) => {
    dark.push(`${key}:${night}`);
    return `${key}:${day}`;
  })}}`);
  const rest = light.replace(/\/\*[\s\S]*?\*\//g, "");
  if (rest.includes("light-dark(")) throw new Error(`${name}.css uses light-dark() outside a :root custom property`);
  // The app can ask for its own theme, which can differ from the phone's.
  return dark.length ? `${light}\n@media(prefers-color-scheme:dark){:root:not([data-theme=light]){${dark.join(";")}}}:root[data-theme=dark]{${dark.join(";")}}` : light;
}

async function styles() {
  const files = readdirSync(path.join(folder, "style")).filter(file => file.endsWith(".css")).map(file => file.slice(0, -4)).sort((a, b) => a === "base" ? -1 : b === "base" ? 1 : a < b ? -1 : 1);
  return Promise.all(files.map(async name => [name, (await transform(splitColours(name, read("style", `${name}.css`)), { loader: "css", target, minify: true })).code.trim()]));
}

/** What every design file gets: the helper, which finds `page` in the function around it, and the styles. */
async function design() {
  const [helper, base] = await Promise.all([transform(read("design/helper.ts"), { loader: "ts", target, minify: true }), transform(read("design/base.css"), { loader: "css", target, minify: true })]);
  return [["helper", helper.code.replace(/<\/script/gi, "<\\/script").trim()], ["css", base.code.trim()]];
}

async function icons() {
  const names = [...new Set([...read("icon-names.ts").matchAll(/"([a-z0-9-]+)"/g)].map(match => match[1]))].sort();
  const lucide = path.join(root, "node_modules/lucide-react/dist/esm/icons");
  return names.map(name => [name, iconNode(path.join(lucide, `${name}.js`)).map(([tag, { key: _key, ...attributes }]) => `<${tag} ${Object.entries(attributes).map(([key, value]) => `${key}="${value}"`).join(" ")}/>`).join("")]);
}

/** Lucide keeps the shape inside the component file. */
function iconNode(file) {
  const source = readFileSync(file, "utf8");
  const other = /export \{ default \} from '\.\/([a-z0-9-]+)\.js'/.exec(source);
  if (other) return iconNode(path.join(path.dirname(file), `${other[1]}.js`));
  const shape = /createLucideIcon\("[^"]+", (\[[\s\S]*?\])\);/.exec(source);
  if (!shape) throw new Error(`Could not read the icon in ${file}`);
  return new Function(`return ${shape[1]}`)();
}

/** Every generated file and its text. */
export async function generated() {
  const [clientFiles, styleFiles, iconFiles, designFiles] = await Promise.all([client(), styles(), icons(), design()]);
  return {
    "client.generated.ts": HEADER + record("CLIENT", "ClientFile", clientFiles),
    "design.generated.ts": HEADER + record("DESIGN", "DesignFile", designFiles),
    "styles.generated.ts": HEADER + record("STYLES", "StyleFile", styleFiles),
    "icons.generated.ts": `${HEADER}import type { IconName } from "./icon-names";\n\nexport const ICONS: Record<IconName, string> = {\n${iconFiles.map(([name, text]) => `  ${JSON.stringify(name)}: ${JSON.stringify(text)},\n`).join("")}};\n`,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  for (const [name, text] of Object.entries(await generated())) {
    writeFileSync(path.join(folder, name), text);
    console.log(`${name} ${(text.length / 1024).toFixed(1)} KB`);
  }
}
