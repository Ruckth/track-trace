/** Finds words on an own picture, with the text recognition that is part of macOS. */
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { sha256Hex } from "../../shared/ticket-pages";
import type { Box } from "../../shared/page-templates/types";
import { checkoutRoot } from "../ticket/environment";
import { closestNames, ScreenStop } from "./screen";

const run = promisify(execFile);
const BY_HAND = 'Write "spot" (and "on") in percent of the picture instead of "target"';
export type FoundText = { text: string; exact: boolean; box?: Box };

/** Built once per version, because a script that is not built takes seconds to start. */
async function finder() {
  if (process.platform !== "darwin") throw new ScreenStop(`words on your own picture can only be found on a Mac. ${BY_HAND}`);
  const source = join(checkoutRoot(), "scripts/pages/find-text.swift"), folder = join(checkoutRoot(), "node_modules/.cache/ticket");
  const program = join(folder, `find-text-${(await sha256Hex(new Uint8Array(readFileSync(source)))).slice(0, 12)}`);
  if (existsSync(program)) return program;
  mkdirSync(folder, { recursive: true });
  const draft = `${program}.${process.pid}`;
  await run("xcrun", ["swiftc", "-O", source, "-o", draft], { timeout: 120_000 }).catch(() => { throw new ScreenStop(`this Mac has no Swift tools (\`xcode-select --install\`). ${BY_HAND}`); });
  renameSync(draft, program);
  return program;
}

export async function readText(picture: string, words: string): Promise<FoundText[]> {
  const { stdout } = await run(await finder(), [picture, words], { timeout: 60_000 }).catch(error => {
    if (error instanceof ScreenStop) throw error;
    throw new ScreenStop(`the words on this picture could not be read. ${BY_HAND}`);
  });
  return stdout.split("\n").filter(Boolean).map(line => JSON.parse(line) as FoundText);
}

/** One place, or a stop with what the picture says. */
export function textPlace(words: string, found: readonly FoundText[]): Box {
  const places = found.filter((item): item is FoundText & { box: Box } => !!item.box), exact = places.filter(item => item.exact);
  const [place, second] = exact.length ? exact : places;
  if (!place) throw new ScreenStop(`no "text:${words}" on this picture.${closestNames(`text:${words}`, found.map(item => `text:${item.text}`))}`);
  if (second) throw new ScreenStop(`"text:${words}" is on this picture ${(exact.length ? exact : places).length} times. ${BY_HAND}`);
  return place.box;
}
