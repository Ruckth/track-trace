/**
 * A stage tells the page tools how to open a project's own screens: where the app
 * runs, who can be signed in, and which prepared screens there are. Track Trace has
 * `scripts/pages/stage.ts`. Another project puts `page-stage.mjs` in its main folder,
 * with this object as its default export.
 */
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import type { BrowserContext } from "playwright";
import { suggestion } from "../../shared/ticket-steps";
import type { PageLanguage } from "../../shared/page-templates/types";
import { inputError } from "../ticket/errors";
import { checkoutRoot } from "../ticket/environment";

export type PageStage = {
  /** Where the app runs, on this computer: `http://127.0.0.1:5173`. */
  address: string;
  /** How to start the app, for the message when it does not answer. */
  start?: string;
  /** Signs a person in, before the first page of the context opens. */
  people?: Record<string, (context: BrowserContext) => Promise<void>>;
  /** Who opens an address when nobody says so. */
  personFor?: (path: string) => string | undefined;
  /** Sets the app's own language, before the first page opens. */
  language?: (context: BrowserContext, language: PageLanguage) => Promise<void>;
  /** Prepared screens for `"open": "scene:name"`. Each returns its address. */
  scenes?: Record<string, (options: { language: PageLanguage }) => Promise<string> | string>;
  /** More rules for the network. Everything outside this computer is blocked anyway. */
  network?: (context: BrowserContext) => Promise<void>;
};

const LOCAL_HOSTS = ["127.0.0.1", "localhost", "[::1]"];

/** Only this computer: no live screen, no customer data in a picture. */
export function localAddress(value: string) {
  let url: URL | undefined;
  try { url = new URL(value); } catch { /* Refused below. */ }
  if (!url || !/^https?:$/.test(url.protocol) || !LOCAL_HOSTS.includes(url.hostname) || url.username || url.password) {
    throw inputError("PAGE_ADDRESS_NOT_LOCAL", `"${value}" is not on this computer. Pictures are only taken from an app that runs here, with sample data.`);
  }
  return url;
}

function projectFolder(from: string) {
  for (let folder = from; ; folder = dirname(folder)) {
    if (existsSync(join(folder, ".git"))) return folder;
    if (dirname(folder) === folder) return undefined;
  }
}

/** The stage of the project the command runs in. */
export async function loadStage(): Promise<PageStage> {
  const project = projectFolder(process.cwd()), own = project && join(project, "page-stage.mjs");
  if (own && existsSync(own)) {
    const { default: stage } = await import(pathToFileURL(own).href) as { default?: PageStage };
    if (typeof stage?.address !== "string") throw inputError("PAGE_STAGE_INVALID", `${own} needs a default export with "address". See docs/page-templates.md.`);
    localAddress(stage.address);
    return stage;
  }
  const { trackTraceStage } = await import("./stage");
  const root = checkoutRoot();
  if (!project || project === root || existsSync(join(project, "scripts/pages/stage.ts"))) return trackTraceStage(root).stage;
  throw inputError("PAGE_STAGE_MISSING", `This project has no page-stage.mjs yet, so its screens cannot be opened. Add one (docs/page-templates.md), or use your own pictures with "picture".`);
}

export function personNamed(stage: PageStage, name: string, at: string) {
  const person = stage.people?.[name];
  if (!person) throw inputError("PAGE_PERSON_UNKNOWN", `${at}"${name}" is not somebody this project can sign in.${suggestion(name, Object.keys(stage.people ?? {}))}`);
  return person;
}
