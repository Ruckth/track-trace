import { buildSync } from "esbuild";
import type { Plugin } from "vite";
import { customerCopy } from "../src/lib/customer-copy";
import type { Language } from "../src/lib/language";
import { translations } from "../src/lib/shared-copy";
import { TEXT_FILES_ID, type LanguageText } from "../src/lib/text-files";

const LANGUAGES: Language[] = ["en", "th"];
/** The text every screen shares, by the record each file exports. */
const TABLES = { "src/lib/shared-copy.ts": "translations", "src/lib/customer-copy.ts": "customerCopy" };

/** What a reader of one language downloads. */
export const languageFile = (language: Language) =>
  JSON.stringify({ translations: translations[language], customerCopy: customerCopy[language] } satisfies LanguageText);

/** In the browser the two records start empty. */
export function emptyTable(id: string) {
  const name = Object.entries(TABLES).find(([file]) => id.replace(/\\/g, "/").endsWith(`/${file}`))?.[1];
  return name && `export const ${name} = {};`;
}

/** Asks for the reader's language beside the first script. Bundled from the app's own rules, so the two can't disagree. */
export const headStart = () => buildSync({
  stdin: { contents: `import { savedLanguage } from "./src/lib/language"; import { preloadText } from "./src/lib/text-files"; preloadText(savedLanguage());`, resolveDir: process.cwd() },
  bundle: true, write: false, format: "iife", minify: true, target: "es2020",
}).outputFiles[0].text.trim();

/**
 * Serves the shared text as one data file per language, so nobody downloads the
 * other one before their first screen. The text files keep both languages side
 * by side for the people and tests that read them; src/lib/i18n.ts adds the
 * fetched language to their records before the app renders.
 */
export function textFilesPlugin(): Plugin {
  const names = {} as Record<Language, string>;
  let base = "/", build = false;
  return {
    name: "text-files",
    enforce: "pre",
    configResolved(config) {
      base = config.base;
      build = config.command === "build";
      if (!build) for (const language of LANGUAGES) names[language] = `${base}text-${language}.json`;
    },
    configureServer(server) {
      for (const language of LANGUAGES) server.middlewares.use(names[language], (_request, response) => {
        response.setHeader("Content-Type", "application/json");
        response.end(languageFile(language));
      });
    },
    transform(_code, id) {
      const code = emptyTable(id);
      return code ? { code, map: null } : undefined;
    },
    buildStart() {
      if (build) for (const language of LANGUAGES) this.emitFile({ type: "asset", name: `text-${language}.json`, source: languageFile(language) });
    },
    transformIndexHtml: {
      order: "post",
      handler(_html, { bundle }) {
        for (const asset of Object.values(bundle ?? {})) for (const language of LANGUAGES) {
          if (asset.type === "asset" && asset.names.includes(`text-${language}.json`)) names[language] = base + asset.fileName;
        }
        // Ahead of the stylesheet: a script after one waits until it has arrived.
        return [
          { tag: "script", attrs: { type: "application/json", id: TEXT_FILES_ID }, children: JSON.stringify(names), injectTo: "head-prepend" as const },
          ...build ? [{ tag: "script", children: headStart(), injectTo: "head-prepend" as const }] : [],
        ];
      },
    },
  };
}
