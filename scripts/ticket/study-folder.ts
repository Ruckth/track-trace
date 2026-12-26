/**
 * Where a study lives between its two commands, and the rule that nothing in
 * this checkout changes a Ticket meanwhile. Sub agents run with the caller's own
 * shell and sign-in, so a Ticket that talks one of them into `./ticket update`
 * must meet a refusal and not only an instruction.
 *
 * `/tmp` on purpose: a sub agent in a sandbox may write there but often not in
 * the home folder, and its TMPDIR can differ from the one of its caller.
 */
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { conflictError, inputError } from "./errors";

export const STUDY_LOCK_MS = 15 * 60_000;
/** Studies hold customer text, so a forgotten one does not stay. */
const STUDY_KEPT_MS = 24 * 60 * 60_000;
export const STUDY_FACTS = "study.json";
export const STUDY_ID = /^[a-z0-9]{6}$/;

/** One folder for each checkout, readable by this user only. */
export function studyFolder(root: string) {
  const user = process.getuid?.();
  const base = user === undefined ? join(tmpdir(), "ticket-study") : `/tmp/ticket-study-${user}`;
  return join(base, createHash("sha256").update(root).digest("hex").slice(0, 12));
}

/** Somebody else on a shared computer could have made the folder first, to read what is put in it. */
export function openStudyFolder(folder: string) {
  const base = join(folder, "..");
  mkdirSync(base, { recursive: true, mode: 0o700 });
  const facts = lstatSync(base);
  if (!facts.isDirectory() || (process.getuid && facts.uid !== process.getuid()) || (process.getuid && facts.mode & 0o077)) {
    throw inputError("STUDY_FOLDER_UNSAFE", `${base} can be opened by other users. Remove it, then run the command again.`);
  }
  mkdirSync(folder, { recursive: true, mode: 0o700 });
}

/** Studies of this checkout with their start time, oldest first. Ones older than a day are removed. */
export function studies(folder: string, now: number) {
  let names: string[];
  try { names = readdirSync(folder); } catch { return []; }
  return names.filter(name => STUDY_ID.test(name)).flatMap(id => {
    try {
      const { startedAt } = JSON.parse(readFileSync(join(folder, id, STUDY_FACTS), "utf8")) as { startedAt: number };
      if (now - startedAt < STUDY_KEPT_MS) return [{ id, startedAt }];
      rmSync(join(folder, id), { recursive: true, force: true });
    } catch {
      // Still being written, removed by another run, or left behind by a start that was stopped.
      try { if (now - lstatSync(join(folder, id)).mtimeMs > STUDY_KEPT_MS) rmSync(join(folder, id), { recursive: true, force: true }); } catch { /* It is gone. */ }
    }
    return [];
  }).sort((a, b) => a.startedAt - b.startedAt);
}

/** Called before every change to a Ticket. */
export function requireNoOpenStudy(folder: string | undefined, now: number) {
  const open = folder === undefined ? undefined : studies(folder, now).find(study => now - study.startedAt < STUDY_LOCK_MS);
  if (open) {
    throw conflictError("STUDY_OPEN", `Sub agents are reading Tickets for study ${open.id}, so nothing can change from this checkout.`,
      `The agent that started it runs \`./ticket study show ${open.id}\`. It also ends ${Math.ceil((open.startedAt + STUDY_LOCK_MS - now) / 60_000)} minutes from now.`);
  }
}
