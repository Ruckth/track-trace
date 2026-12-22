/** Local reading of a questions file. It needs no session, so mistakes surface first. */

import { readFile } from "node:fs/promises";
import { parseAskFile, type AskQuestion } from "../../shared/customer-asks";
import { inputError } from "./errors";

const MAX_FILE_BYTES = 1024 * 1024;

export async function readAskFile(path: string): Promise<{ title: string; questions: AskQuestion[] }> {
  let source: string;
  try {
    const bytes = await readFile(path);
    if (bytes.length > MAX_FILE_BYTES) throw inputError("ASK_TOO_LARGE", "The questions file is larger than 1 MiB.");
    source = bytes.toString("utf8");
  } catch (error) {
    if ((error as { exitCode?: number }).exitCode !== undefined) throw error;
    throw inputError("ASK_FILE_UNREADABLE", `The questions file "${path}" could not be read.`);
  }
  const parsed = parseAskFile(source);
  if (!parsed.ok) {
    const lines = parsed.problems.map(problem => problem.path ? `${problem.path}: ${problem.message}` : problem.message);
    throw inputError(parsed.problems[0].code, lines.join(" "));
  }
  return { title: parsed.title ?? "", questions: parsed.questions };
}
