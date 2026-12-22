/**
 * Code beside a step: a few lines copied from one file, so staff see what the
 * agent means without opening an editor. The CLI and the server share the rules
 * that keep private files and secrets out.
 */
import { stepError } from "./ticket-steps";

export const CODE_LIMITS = { lines: 60, characters: 4_000, path: 240, repo: 80, context: 3 } as const;

/** `text` starts at line `start`; `from` to `to` are the lines that matter. */
export type StepCode = { kind: "code"; repo: string; path: string; start: number; from: number; to: number; text: string; commit?: string };

const PRIVATE_NAME = new RegExp(`^(?:${[
  "\\.env.*", ".+\\.env", "\\.npmrc", "\\.netrc", "\\.pgpass", "\\.pypirc", "\\.htpasswd", "\\.dockercfg", "\\.git-credentials",
  "id_(?:rsa|dsa|ecdsa|ed25519).*", "(?:credentials?|secrets?)(?:\\.(?:json|ya?ml|toml|ini|csv|txt|xml|plist))?", "service[-_]?account.*\\.json", "kubeconfig.*",
  ".+\\.(?:pem|key|p8|p12|pfx|jks|keystore|kdbx|tfvars|tfstate)",
].join("|")})$`, "i");

/** Files that hold keys or passwords by convention are never copied, whatever they contain. */
export function isPrivateCodePath(path: string) {
  return path.split("/").some(segment => segment === ".git" || PRIVATE_NAME.test(segment));
}

const NAMED = "(?:secret|token|passw(?:or)?d|passphrase|pwd|credentials?|(?:api|access|private|deploy|signing|encryption)[_-]?key)";
const SECRETS = [
  // Keys that say what they are, wherever they appear.
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/, /\bgh[pousr]_[A-Za-z0-9]{30,}/, /\bgithub_pat_\w{30,}/, /\bglpat-[\w-]{16,}/, /\bnpm_[A-Za-z0-9]{30,}/,
  /\b[sr]k_(?:live|test)_[A-Za-z0-9]{8,}/, /\bwhsec_[A-Za-z0-9+/=]{16,}/, /\bsk-[A-Za-z0-9_-]{20,}/, /\bxox[abprs]-[A-Za-z0-9-]{10,}/, /\bAIza[0-9A-Za-z_-]{30,}/, /\beyJ[\w-]{10,}\.eyJ[\w-]{10,}\./,
  /\b(?:prod|dev|preview|project):[\w:-]+\|[A-Za-z0-9+/=_-]{16,}/,
  // A password inside an address.
  /\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@"'`]*:[^\s/@"'`$<{]+@/i,
  // A value in quotes behind a telling name: letters mixed with digits, or something long that is no plain word.
  new RegExp(`${NAMED}[\\w-]*["'\`]?\\s*[:=]\\s*["'\`](?:(?=[^"'\`]*\\d)[!#%-&(-_a-~]{8,}|(?=[^"'\`]*[^a-z"'\`])[!#%-&(-_a-~]{16,})["'\`]`, "i"),
  // NAME=value as shells and env files write it. References such as $NAME, <name> and {name} are fine.
  /^\s*(?:export\s+|ENV\s+|-\s+)?[A-Z][A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|PASSPHRASE|KEY|CREDENTIALS?)[A-Z0-9_]*=(?![$<{"'`])\S{8,}/m,
];
/** Configuration files write passwords without quotes. */
const PLAIN_FILE = /\.(?:ya?ml|properties|ini|conf|cfg|toml)$/i;
const PLAIN_SECRET = new RegExp(`^\\s*(?:-\\s+)?[\\w.-]*${NAMED}[\\w.-]*\\s*[:=]\\s*(?![$<{"'\`]|(?:true|false|null)\\b)\\S{8,}`, "im");

export const hasSecret = (text: string, path = "") => SECRETS.some(pattern => pattern.test(text)) || (PLAIN_FILE.test(path) && PLAIN_SECRET.test(text));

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
  if (hasSecret(text, path)) throw stepError("STEP_CODE_PRIVATE", `Those lines of "${path}" look like they hold a key or password.`);
  return { kind: "code", repo, path, start, from, to, text, ...(commit === undefined ? {} : { commit }) };
}
