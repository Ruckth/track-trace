import { buildSync } from "esbuild";
import type { Plugin } from "vite";

/** The colours and the type of src/index.css, for the moment before it arrives. */
const STYLE = `#first-paint{position:absolute;top:0;left:0;right:0;min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.75rem;background:hsl(0 0% 100%);color:hsl(220 24% 12%);font:16px/1.5 Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
.dark #first-paint{background:hsl(220 16% 10%);color:hsl(210 37% 96%)}
#first-paint svg{color:hsl(221 24% 31%)}.dark #first-paint svg{color:hsl(213 29% 83%)}
@media (prefers-reduced-motion:no-preference){#first-paint svg{animation:first-paint 1s linear infinite}}
@keyframes first-paint{to{transform:rotate(360deg)}}`;

const bundled = () => buildSync({
  stdin: { contents: `import { firstPaint } from "./src/app/first-paint"; import { preloadApp } from "./src/app/first-files"; firstPaint(); preloadApp();`, resolveDir: process.cwd() },
  bundle: true, write: false, format: "iife", minify: true, target: "es2020", alias: { "@": "./src" },
}).outputFiles[0].text.trim();

const ROOT = '<div id="root"></div>';
const SHEET = /\s*<link rel="stylesheet"[^>]*>/g;

/**
 * Draws the pending screen from index.html itself, then asks for the app. A
 * stylesheet in the head holds back everything on the page, so it moves below
 * that screen: the page paints with its first answer, and the scripts still wait
 * for the styles.
 */
export function withFirstPaint(html: string, code = bundled()) {
  const sheets = html.match(SHEET);
  if (!sheets || !html.includes(ROOT)) throw new Error("index.html has no stylesheet or no root to draw the first screen around");
  return html.replace(SHEET, "").replace("</head>", () => `  <style>${STYLE}</style>\n  </head>`)
    .replace(ROOT, () => `${ROOT}\n    <script>${code}</script>${sheets.join("")}`);
}

export function firstPaintPlugin(): Plugin {
  return {
    name: "first-paint",
    apply: "build",
    // After the plugins that add to the head, so their scripts stay ahead of the stylesheet too.
    transformIndexHtml: { order: "post", handler: (html, { path }) => path === "/index.html" ? withFirstPaint(html) : html },
  };
}
