/** Reads `--code src/receipt.tsx:7-12` from the repository the file belongs to. */
import { execFile } from "node:child_process";
import { readFile, realpath } from "node:fs/promises";
import { basename, dirname, relative, sep } from "node:path";
import { promisify } from "node:util";
import { CODE_LIMITS, isPrivateCodePath, validateStepCode, type StepCode } from "../../shared/step-code";
import { inputError, validated } from "./errors";

const run = promisify(execFile);
const git = async (cwd: string, ...args: string[]) => (await run("git", ["-C", cwd, ...args])).stdout.trim();

export async function readStepCode(spec: string): Promise<StepCode> {
  const match = /^(.+?):(\d+)(?:-(\d+))?$/.exec(spec.trim());
  if (!match) throw inputError("STEP_CODE_INVALID", `"${spec}" must look like src/receipt.tsx:7 or src/receipt.tsx:7-12.`);
  const [from, to] = [Number(match[2]), Number(match[3] ?? match[2])];
  // The name alone is enough to refuse, before the disk is touched.
  if (isPrivateCodePath(basename(match[1]))) throw inputError("STEP_CODE_PRIVATE", `"${match[1]}" can hold secrets, so it is never copied to a Ticket.`);
  let file: string;
  try { file = await realpath(match[1]); } catch { throw inputError("STEP_CODE_UNREADABLE", `"${match[1]}" could not be read.`); }
  let root: string;
  try { root = await realpath(await git(dirname(file), "rev-parse", "--show-toplevel")); } catch {
    throw inputError("STEP_CODE_INVALID", `"${match[1]}" is not inside a git repository.`);
  }
  const path = relative(root, file).split(sep).join("/");
  // Again on the real path, which a link can hide, before a single byte is read.
  if (isPrivateCodePath(path)) throw inputError("STEP_CODE_PRIVATE", `"${path}" can hold secrets, so it is never copied to a Ticket.`);
  const ignored = await git(root, "check-ignore", "-q", "--", path).then(() => true, () => false);
  if (ignored) throw inputError("STEP_CODE_PRIVATE", `Git ignores "${path}", so it is not copied to a Ticket.`);
  let text: string;
  try { text = await readFile(file, "utf8"); } catch { throw inputError("STEP_CODE_UNREADABLE", `"${path}" could not be read.`); }
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  if (from < 1 || to < from || to > lines.length) throw inputError("STEP_CODE_INVALID", `"${path}" has ${lines.length} lines; ${from} to ${to} is not among them.`);
  const spare = Math.max(0, Math.min(CODE_LIMITS.context, Math.floor((CODE_LIMITS.lines - (to - from + 1)) / 2)));
  const cut = (context: number) => {
    const start = Math.max(1, from - context);
    return { start, text: lines.slice(start - 1, to + context).join("\n") };
  };
  // Lines around the ones that matter help, unless they are what makes it too long.
  const around = cut(spare);
  const shown = around.text.length > CODE_LIMITS.characters ? cut(0) : around;
  const origin = await git(root, "config", "--get", "remote.origin.url").catch(() => "");
  const commit = await git(root, "rev-parse", "--short=12", "HEAD").catch(() => "");
  return validated(() => validateStepCode({
    kind: "code", repo: basename(origin || root).replace(/\.git$/, "") || basename(root), path, from, to, ...shown, ...(commit ? { commit } : {}),
  }));
}
