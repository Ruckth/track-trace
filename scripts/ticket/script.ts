/**
 * `ticket run`: a short script over the SDK in one process, so an agent can
 * loop, join and count without printing every row into its context. The script
 * has the caller's own shell authority; it is not a sandbox.
 */
import { inspect } from "node:util";
import type { TicketClient } from "./sdk";

type Script = (tt: TicketClient, console: Pick<Console, "log">) => Promise<unknown>;
const AsyncFunction = (async () => {}).constructor as new (...args: string[]) => Script;

function shown(value: unknown) {
  return typeof value === "string" ? value : inspect(value, { depth: 6, maxArrayLength: 200, breakLength: 160, compact: 3 });
}

/** Prints everything the script logs, then its return value. */
export async function runScript(source: string, tt: TicketClient, print: (line: string) => void) {
  const result = await new AsyncFunction("tt", "console", source)(tt, { log: (...values: unknown[]) => print(values.map(shown).join(" ")) });
  if (result !== undefined) print(shown(result));
}
