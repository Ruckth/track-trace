/**
 * Code beside a step: a few lines copied from one file, so staff see what the
 * agent means without opening an editor. The CLI and the server share the rules
 * that keep private files and secrets out.
 */
import { stepError } from "./ticket-steps";

export const CODE_LIMITS = { lines: 60, characters: 4_000, path: 240, repo: 80, context: 3 } as const;

/** `text` starts at line `start`; `from` to `to` are the lines that matter. */
export type StepCode = { kind: "code"; repo: string; path: string; start: number; from: number; to: number; text: string; commit?: string };

const PRIVATE_NAME = /^(?:\.env.*|\.npmrc|\.netrc|\.pgpass|id_(?:rsa|dsa|ecdsa|ed25519).*|credentials.*|secrets?\..+|.+\.(?:pem|key|p12|pfx|jks|keystore))$/i;

/** Files that hold keys or passwords by convention are never copied, whatever they contain. */
export function isPrivateCodePath(path: string) {
  return path.split("/").some(segment => segment === ".git" || PRIVATE_NAME.test(segment));
}

const SECRETS = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\bAKIA[0-9A-Z]{16}\b/, /\bgh[pousr]_[A-Za-z0-9]{30,}/, /\bgithub_pat_\w{30,}/,
  /\bsk-[A-Za-z0-9_-]{20,}/, /\bxox[abprs]-[A-Za-z0-9-]{10,}/, /\bAIza[0-9A-Za-z_-]{30,}/, /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\./,
  /(?:secret|token|passw(?:or)?d|api[_-]?key)["']?\s*[:=]\s*["'`][^"'`\s$]{16,}["'`]/i,
];

export const hasSecret = (text: string) => SECRETS.some(pattern => pattern.test(text));

/** The server repeats every check, because not every client is our CLI. */
export function validateStepCode(input: StepCode): StepCode {
  const { repo, path, start, from, to, text, commit } = input;
  const lines = text.split("\n").length;
  const clean = (value: string, max: number) => value.length > 0 && value.length <= max && value.trim() === value && !/[\u0000-\u001f\u007f\\]/.test(value);
  if (!clean(repo, CODE_LIMITS.repo) || !clean(path, CODE_LIMITS.path) || path.startsWith("/") || path.split("/").includes("..")
    || (commit !== undefined && !/^[0-9a-f]{7,40}$/.test(commit))) throw stepError("STEP_CODE_INVALID", `"${path}" is not a file in a repository.`);
  if (isPrivateCodePath(path)) throw stepError("STEP_CODE_PRIVATE", `"${path}" can hold secrets, so it is never copied to a Ticket.`);
  if (![start, from, to].every(Number.isSafeInteger) || start < 1 || from < start || to < from || to > start + lines - 1) {
    throw stepError("STEP_CODE_INVALID", `"${path}" has no lines ${from} to ${to}.`);
  }
  if (lines > CODE_LIMITS.lines || text.length > CODE_LIMITS.characters) {
    throw stepError("STEP_CODE_TOO_LONG", `Show at most ${CODE_LIMITS.lines} lines of "${path}".`);
  }
  if (hasSecret(text)) throw stepError("STEP_CODE_PRIVATE", `Those lines of "${path}" look like they hold a key or password.`);
  return { kind: "code", repo, path, start, from, to, text, ...(commit === undefined ? {} : { commit }) };
}
