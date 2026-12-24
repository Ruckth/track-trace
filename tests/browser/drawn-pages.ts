/** Drawn pages at an address of their own, with the headers of the real page host. For all three engines. */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { after } from "node:test";
import { chromium, firefox, webkit, type Browser, type BrowserContextOptions } from "playwright";
import { newContext } from "../../scripts/browser-evidence";
import { PAGE_ALLOW, pageSecurityHeaders, TEMPLATE_SANDBOX } from "../../shared/ticket-pages";

const ENGINES = { chromium, firefox, webkit };
export type Engine = keyof typeof ENGINES;
export const engines = Object.keys(ENGINES) as Engine[];
const browsers = new Map<Engine, Promise<Browser>>();
export const browser = (engine: Engine) => {
  if (!browsers.has(engine)) browsers.set(engine, ENGINES[engine].launch());
  return browsers.get(engine)!;
};
export const phone = { viewport: { width: 390, height: 844 } }, computer = { viewport: { width: 1240, height: 900 } };

/** What the pages are, by name, and the picture files that belong to all of them. */
export const documents = new Map<string, string>();
export const files = new Map<string, { type: string; bytes: Uint8Array }>();

let server: Promise<{ url: string; server: Server }> | undefined;
export function site() {
  return server ??= (async () => {
    const instance = createServer((request, response) => {
      const [, , name = "", file = ""] = new URL(request.url!, "http://127.0.0.1").pathname.split("/");
      const host = `http://127.0.0.1:${(instance.address() as AddressInfo).port}`;
      if (name === "frame") {
        response.setHeader("Content-Type", "text/html").end(`<!doctype html><html lang="en"><title>Frame</title><style>html,body,iframe{margin:0;width:100%;height:100%;border:0;display:block}</style><iframe title="Page" sandbox="${TEMPLATE_SANDBOX}" allow="${PAGE_ALLOW}" src="/p/${file}/index.html"></iframe><script>said=[];addEventListener("message",event=>said.push(event.data))</script>`);
        return;
      }
      for (const [key, value] of Object.entries(pageSecurityHeaders(host, name, [host], TEMPLATE_SANDBOX))) response.setHeader(key, value);
      const picture = files.get(file);
      if (picture) response.setHeader("Content-Type", picture.type).end(Buffer.from(picture.bytes));
      else if (documents.has(name)) response.setHeader("Content-Type", "text/html; charset=utf-8").end(documents.get(name));
      else response.writeHead(404).end();
    });
    await new Promise<void>(resolve => instance.listen(0, "127.0.0.1", resolve));
    return { url: `http://127.0.0.1:${(instance.address() as AddressInfo).port}`, server: instance };
  })();
}
after(async () => {
  for (const instance of browsers.values()) await (await instance).close();
  if (server) (await server).server.close();
});

/** `framed`: inside a locked frame, as in the app. */
export async function open(engine: Engine, name: string, options: BrowserContextOptions, framed = false) {
  const context = await newContext(await browser(engine), options);
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const errors: string[] = [];
  // The evidence context blocks service workers with a script of its own, which a sandboxed page refuses.
  const note = (message: string) => { if (!/service ?worker/i.test(message)) errors.push(message); };
  page.on("pageerror", error => note(error.message));
  page.on("console", message => { if (message.type() === "error") note(message.text()); });
  await page.goto(`${(await site()).url}/p/${framed ? "frame/" : ""}${name}${framed ? "" : "/index.html"}`);
  return { page, errors };
}
