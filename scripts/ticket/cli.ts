/**
 * Argument parsing and local validation. Nothing here touches the network, the
 * filesystem, or the Keychain: `parseTicketArgs` either returns a fully
 * validated `TicketCommand` or throws a `TicketCliError` with its exit code.
 *
 * Which flags and arguments exist is decided by the command registry, and what
 * counts as valid Ticket text is decided by the Convex domain modules, so the
 * CLI cannot drift from either.
 */

import { validateTicketText } from "../../shared/ticket-state";
import { normalizeRequestId, type TicketContent } from "../../convex/ticket_requests";
import { normalizeProjectKey, parseTicketReference } from "../../shared/ticket-numbers";
import { TOLD_VIA } from "../../shared/customers";
import type { Deployment } from "./deployment";
import { inputError, usageError, validated } from "./errors";
import { LANGUAGES, PAGE_DEVICES, type PageDevice, type PageLanguage } from "../../shared/page-templates/types";
import { commandDefinition, type CommandOption, type TicketCommandDefinition } from "./registry";
import { isTicketStatus, type TicketStatus } from "../../shared/ticket-status-words";
import { stepsCommand, type StepsCommand } from "./steps";

type ToldVia = (typeof TOLD_VIA)[number];
type TicketRequest = TicketContent & { requestId?: string; projectKey?: string; /** A name or an id, as it was typed. */ customer?: string; toldVia?: ToldVia };

/** A parsed `POS-0012` reference. */
export type TicketRef = { projectKey: string; ticketNumber: number };

export type TicketCommand =
  | { kind: "help"; command?: string }
  | { kind: "commands" }
  | { kind: "login"; deployment: Deployment; url?: string }
  | { kind: "whoami"; deployment: Deployment }
  | { kind: "logout"; deployment: Deployment }
  | { kind: "list"; deployment: Deployment; projectKey?: string; includeArchived: boolean }
  | { kind: "get"; deployment: Deployment; ref: TicketRef; includeArchived: boolean }
  | { kind: "create"; deployment: Deployment; request: TicketRequest; images: string[]; dryRun: boolean }
  | { kind: "attach"; deployment: Deployment; ref: TicketRef; expectedVersion: number; images: string[]; requestId?: string }
  | { kind: "update"; deployment: Deployment; ref: TicketRef; title?: string; description?: string; expectedVersion: number }
  | { kind: "status"; deployment: Deployment; ref: TicketRef; status: TicketStatus; expectedVersion: number }
  | { kind: "archive"; deployment: Deployment; ref: TicketRef; expectedVersion: number }
  | { kind: "restore"; deployment: Deployment; ref: TicketRef; expectedVersion: number }
  | { kind: "ask"; deployment: Deployment; ref: TicketRef; file: string; send: boolean; neededBy?: number; requestId?: string }
  | { kind: "answers"; deployment: Deployment; ref: TicketRef }
  | (StepsCommand & { deployment: Deployment; ref: TicketRef })
  | { kind: "pageNew"; template: string; folder: string; ownPictures: boolean }
  | { kind: "pageCheck"; file: string; retake?: boolean; /** The Ticket whose steps fill the tasks of the page. */ from?: { deployment: Deployment; ref: TicketRef } }
  | { kind: "pageNames"; address: string; as?: string; device: PageDevice; lang: PageLanguage; taps: string[] }
  | { kind: "pageGrab"; address: string; out: string; name: string; as?: string; device: PageDevice; lang: PageLanguage; taps: string[]; part?: string }
  | { kind: "pagePublish"; deployment: Deployment; ref: TicketRef; source: string; entry?: string; replace?: string; retake?: boolean; requestId?: string }
  | { kind: "pageGet"; deployment: Deployment; ref: TicketRef; pageId: string; out: string }
  | { kind: "pageList"; deployment: Deployment; ref: TicketRef }
  | { kind: "pageShare"; deployment: Deployment; ref: TicketRef; pageId: string; audience: ShareAudience; message?: string; requestId?: string }
  | { kind: "pageRevoke"; deployment: Deployment; ref: TicketRef; pageId: string };

const SHARE_AUDIENCES = ["customer", "link", "staff"] as const;
export type ShareAudience = (typeof SHARE_AUDIENCES)[number];

/** A single Ticket plus the optimistic-lock version every write must carry. */
type VersionedTicket = { deployment: Deployment; ref: TicketRef; expectedVersion: number };

type ScannedArguments = { values: Map<string, string[]>; flags: Set<string>; positionals: string[] };

const JSON_KEYS = ["title", "description", "requestId", "project", "customer", "via"] as const;
type JsonRequest = Partial<Record<(typeof JSON_KEYS)[number], string>>;

/**
 * The validator needs a title to validate a description, but only the
 * description it returns is used for `update --description`.
 */
const TITLE_PLACEHOLDER = "placeholder";

function splitFlag(arg: string) {
  const at = arg.indexOf("=");
  return at < 0 ? { name: arg, value: undefined } : { name: arg.slice(0, at), value: arg.slice(at + 1) };
}

/** Splits argv into option values, boolean flags, and positionals for one command. */
function scanArguments(definition: TicketCommandDefinition, argv: string[]): ScannedArguments {
  const allowed = new Map<string, CommandOption>(definition.options.map((option) => [option.name, option]));
  const values = new Map<string, string[]>();
  const flags = new Set<string>();
  const positionals: string[] = [];

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) {
      positionals.push(arg);
      continue;
    }
    const { name, value } = splitFlag(arg);
    const option = allowed.get(name);
    if (!option) throw usageError("UNKNOWN_FLAG", `Unknown option "${name}" for ${definition.name}.`);
    if ((values.has(name) || flags.has(name)) && !option.repeatable) {
      throw usageError("DUPLICATE_FLAG", `${name} was given more than once.`);
    }
    if (!option.value) {
      if (value !== undefined) throw usageError("UNEXPECTED_VALUE", `${name} does not take a value.`);
      flags.add(name);
      continue;
    }
    if (value !== undefined) {
      values.set(name, [...(values.get(name) ?? []), value]);
      continue;
    }
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--")) throw usageError("MISSING_VALUE", `${name} requires a value.`);
    values.set(name, [...(values.get(name) ?? []), next]);
    index += 1;
  }

  return { values, flags, positionals };
}

function assertArity(definition: TicketCommandDefinition, positionals: string[]) {
  const required = definition.arguments.filter((argument) => argument.required).length;
  if (positionals.length < required) {
    throw usageError("MISSING_ARGUMENT", `${definition.name} requires ${definition.arguments[0]?.name ?? "an argument"}.`);
  }
  if (positionals.length > definition.arguments.length && !definition.arguments.at(-1)?.variadic) {
    throw usageError("UNEXPECTED_ARGUMENT", `${definition.name} received an unexpected argument "${positionals[definition.arguments.length]}".`);
  }
}

function assertRequiredOptions(definition: TicketCommandDefinition, scanned: ScannedArguments) {
  for (const option of definition.options) {
    if (!option.required || scanned.values.has(option.name) || scanned.flags.has(option.name)) continue;
    const code = `${option.name.slice(2).replace(/-/g, "_").toUpperCase()}_REQUIRED`;
    throw usageError(code, `${option.name} is required for ${definition.name}.`);
  }
}

/**
 * One command's arguments after scanning, exposed as named reads instead of raw
 * maps so each command builder states what it needs.
 */
class CommandInput {
  private constructor(
    private readonly definition: TicketCommandDefinition,
    private readonly scanned: ScannedArguments,
  ) {}

  static parse(commandName: string, argv: string[]) {
    const definition = commandDefinition(commandName);
    if (!definition) throw usageError("UNKNOWN_COMMAND", `Unknown command "${commandName}".`);
    const scanned = scanArguments(definition, argv);
    assertArity(definition, scanned.positionals);
    assertRequiredOptions(definition, scanned);
    return new CommandInput(definition, scanned);
  }

  get name() {
    return this.definition.name;
  }

  /** Development unless `--prod` or `--local` was passed; production is never inferred. */
  get deployment(): Deployment {
    const { flags } = this.scanned;
    if (flags.has("--prod") && flags.has("--local")) throw usageError("DEPLOYMENT_CONFLICT", "Use --prod or --local, not both.");
    return flags.has("--prod") ? "prod" : flags.has("--local") ? "local" : "dev";
  }

  flag(name: `--${string}`) {
    return this.scanned.flags.has(name);
  }

  text(name: `--${string}`) {
    return this.scanned.values.get(name)?.at(-1);
  }

  texts(name: `--${string}`) {
    return this.scanned.values.get(name) ?? [];
  }

  /** The `KEY-####` reference and `--expected-version` a Ticket write needs. */
  versionedTicket(): VersionedTicket {
    return { deployment: this.deployment, ref: this.ticketRef(), expectedVersion: this.expectedVersion() };
  }

  ticketRef(value = this.scanned.positionals[0] ?? ""): TicketRef {
    const ref = parseTicketReference(value);
    if (!ref) throw inputError("INVALID_TICKET", `"${value}" is not a Ticket reference. Expected KEY-####, for example TKT-0007.`);
    return ref;
  }

  /** Every argument from `index` on, for a command whose last argument repeats. */
  rest(index: number) {
    return this.scanned.positionals.slice(index);
  }

  positional(index: number) {
    return this.scanned.positionals[index];
  }

  /** `--project` (or `project` in --json), normalized; absent when not given. */
  projectKey(fallback?: string) {
    const value = this.text("--project") ?? fallback;
    return value === undefined ? undefined : validated(() => normalizeProjectKey(value));
  }

  expectedVersion() {
    const value = this.text("--expected-version");
    if (value === undefined) throw usageError("EXPECTED_VERSION_REQUIRED", "--expected-version is required for this command.");
    const version = Number(value);
    if (!Number.isSafeInteger(version) || version < 0) {
      throw inputError("INVALID_EXPECTED_VERSION", "--expected-version must be a non-negative integer.");
    }
    return version;
  }

  /** `--json` as a partial create request; absent means an empty request. */
  jsonRequest(): JsonRequest {
    const raw = this.text("--json");
    if (raw === undefined) return {};
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw usageError("INVALID_JSON", "--json is not valid JSON.");
    }
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw usageError("INVALID_JSON", "--json must be a JSON object.");
    }
    const supported = new Set<string>(JSON_KEYS);
    for (const [key, value] of Object.entries(parsed)) {
      if (!supported.has(key)) throw usageError("UNKNOWN_JSON_KEY", `--json does not support the key "${key}".`);
      if (typeof value !== "string") throw usageError("INVALID_JSON_VALUE", `--json key "${key}" must be a string.`);
    }
    return parsed as JsonRequest;
  }
}

function createRequest(input: CommandInput): TicketRequest {
  const json = input.jsonRequest();
  const title = input.text("--title") ?? json.title;
  if (title === undefined) throw usageError("TITLE_REQUIRED", "--title is required directly or through --json.");
  const description = input.text("--description") ?? json.description ?? "";
  const requestId = input.text("--request-id") ?? json.requestId;
  const projectKey = input.projectKey(json.project);
  const customer = input.text("--customer") ?? json.customer, via = input.text("--via") ?? json.via;
  const toldVia = TOLD_VIA.find(way => way === via);
  if (via !== undefined && !toldVia) throw inputError("INVALID_VIA", `--via is one of: ${TOLD_VIA.join(", ")}.`);
  return validated(() => ({
    ...validateTicketText(title, description),
    ...(requestId === undefined ? {} : { requestId: normalizeRequestId(requestId) }),
    ...(projectKey === undefined ? {} : { projectKey }),
    ...(customer === undefined ? {} : { customer }),
    ...(toldVia ? { toldVia } : {}),
  }));
}

function updateCommand(input: CommandInput): TicketCommand {
  const title = input.text("--title");
  const description = input.text("--description");
  const replacement = validated(() => ({
    ...(title === undefined ? {} : { title: validateTicketText(title, "").title }),
    ...(description === undefined ? {} : { description: validateTicketText(TITLE_PLACEHOLDER, description).description }),
  }));
  if (title === undefined && description === undefined) {
    throw usageError("UPDATE_REQUIRED", "update requires --title and/or --description.");
  }
  return { kind: "update", ...input.versionedTicket(), ...replacement };
}

function statusCommand(input: CommandInput): TicketCommand {
  const status = input.text("--status");
  if (!status) throw usageError("STATUS_REQUIRED", "--status is required.");
  if (!isTicketStatus(status)) throw inputError("INVALID_STATUS", `Unsupported Ticket status "${status}".`);
  return { kind: "status", ...input.versionedTicket(), status };
}

/** `--needed-by YYYY-MM-DD` as the last millisecond of that local day. */
function endOfDay(value: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const [year, month, day] = match ? match.slice(1).map(Number) : [0, 0, 0];
  const date = new Date(year, month - 1, day, 23, 59, 59, 999);
  if (!match || date.getMonth() !== month - 1 || date.getDate() !== day) {
    throw inputError("INVALID_NEEDED_BY", "--needed-by must be a date as YYYY-MM-DD.");
  }
  return date.getTime();
}

/** A screen of the app on this computer: which one, for whom, and what is pressed first. */
function pageScreen(input: CommandInput) {
  const as = input.text("--as"), device = input.text("--device") ?? "phone", lang = input.text("--lang") ?? "th";
  if (!(PAGE_DEVICES as readonly string[]).includes(device)) throw inputError("INVALID_DEVICE", `--device is one of: ${PAGE_DEVICES.join(", ")}.`);
  if (!(LANGUAGES as readonly string[]).includes(lang)) throw inputError("INVALID_LANGUAGE", `--lang is one of: ${LANGUAGES.join(", ")}.`);
  return { address: input.positional(0), ...(as === undefined ? {} : { as }), device: device as PageDevice, lang: lang as PageLanguage, taps: input.texts("--tap") };
}

function askCommand(input: CommandInput): TicketCommand {
  const neededBy = input.text("--needed-by");
  const requestId = input.text("--request-id");
  return {
    kind: "ask", deployment: input.deployment, ref: input.ticketRef(), file: input.positional(1), send: input.flag("--send"),
    ...(neededBy === undefined ? {} : { neededBy: endOfDay(neededBy) }),
    ...(requestId === undefined ? {} : { requestId: validated(() => normalizeRequestId(requestId)) }),
  };
}

function buildCommand(input: CommandInput): TicketCommand {
  const deployment = input.deployment;
  switch (input.name) {
    case "commands":
      return { kind: "commands" };
    case "login": {
      const url = input.text("--url");
      return { kind: "login", deployment, ...(url === undefined ? {} : { url }) };
    }
    case "whoami":
      return { kind: "whoami", deployment };
    case "logout":
      return { kind: "logout", deployment };
    case "list": {
      const projectKey = input.projectKey();
      return { kind: "list", deployment, ...(projectKey === undefined ? {} : { projectKey }), includeArchived: input.flag("--include-archived") };
    }
    case "get":
      return { kind: "get", deployment, ref: input.ticketRef(), includeArchived: input.flag("--include-archived") };
    case "create":
      return { kind: "create", deployment, request: createRequest(input), images: input.texts("--image"), dryRun: input.flag("--dry-run") };
    case "attach": {
      const requestId = input.text("--request-id");
      return {
        kind: "attach",
        ...input.versionedTicket(),
        images: input.texts("--image"),
        ...(requestId === undefined ? {} : { requestId: validated(() => normalizeRequestId(requestId)) }),
      };
    }
    case "update":
      return updateCommand(input);
    case "status":
      return statusCommand(input);
    case "archive":
      return { kind: "archive", ...input.versionedTicket() };
    case "restore":
      return { kind: "restore", ...input.versionedTicket() };
    case "ask":
      return askCommand(input);
    case "answers":
      return { kind: "answers", deployment, ref: input.ticketRef() };
    case "steps":
      return { deployment, ref: input.ticketRef(), ...stepsCommand(input) };
    case "page new":
      return { kind: "pageNew", template: input.positional(0), folder: input.positional(1), ownPictures: input.flag("--own-pictures") };
    case "page check":
      return { kind: "pageCheck", file: input.positional(0), ...(input.flag("--retake") ? { retake: true } : {}), ...(input.text("--ticket") === undefined ? {} : { from: { deployment, ref: input.ticketRef(input.text("--ticket")) } }) };
    case "page names":
      return { kind: "pageNames", ...pageScreen(input) };
    case "page grab": {
      const out = input.text("--out"), part = input.text("--part");
      if (!out) throw inputError("INVALID_INPUT", "--out <folder> is missing: the folder of the plan.");
      return { kind: "pageGrab", ...pageScreen(input), out, name: input.text("--name") ?? "screen", ...(part === undefined ? {} : { part }) };
    }
    case "page publish": {
      const entry = input.text("--entry"), replace = input.text("--replace");
      const requestId = input.text("--request-id");
      return {
        kind: "pagePublish", deployment, ref: input.ticketRef(), source: input.positional(1), ...(input.flag("--retake") ? { retake: true } : {}),
        ...(entry === undefined ? {} : { entry }), ...(replace === undefined ? {} : { replace }),
        ...(requestId === undefined ? {} : { requestId: validated(() => normalizeRequestId(requestId)) }),
      };
    }
    case "page get":
      return { kind: "pageGet", deployment, ref: input.ticketRef(), pageId: input.text("--page")!, out: input.text("--out")! };
    case "page list":
      return { kind: "pageList", deployment, ref: input.ticketRef() };
    case "page share": {
      const audience = SHARE_AUDIENCES.find(name => name === input.text("--with"));
      if (!audience) throw usageError("PAGE_AUDIENCE_INVALID", `--with must be one of: ${SHARE_AUDIENCES.join(", ")}.`);
      const message = input.text("--message"), requestId = input.text("--request-id");
      if (message !== undefined && audience === "staff") throw usageError("PAGE_MESSAGE_UNUSED", "Taking a page back sends no message.");
      return {
        kind: "pageShare", deployment, ref: input.ticketRef(), pageId: input.text("--page")!, audience,
        ...(message === undefined ? {} : { message }),
        ...(requestId === undefined ? {} : { requestId: validated(() => normalizeRequestId(requestId)) }),
      };
    }
    case "page revoke":
      return { kind: "pageRevoke", deployment, ref: input.ticketRef(), pageId: input.text("--page")! };
    default:
      throw usageError("UNKNOWN_COMMAND", `Unknown command "${input.name}".`);
  }
}

function helpCommand(rest: string[]): TicketCommand {
  const [command] = splitCommand(rest);
  if (rest.length > (command?.includes(" ") ? 2 : 1)) throw usageError("UNEXPECTED_ARGUMENT", "help accepts at most one command name.");
  if (command && !commandDefinition(command)) throw usageError("UNKNOWN_COMMAND", `Unknown command "${command}".`);
  return { kind: "help", ...(command ? { command } : {}) };
}

const HELP_FLAGS = ["--help", "-h"];

/** `page` takes a subcommand: `page publish` is one registry command. */
function splitCommand(argv: string[]): [string | undefined, string[]] {
  const [first, second, ...rest] = argv;
  if (first === "page" && second !== undefined && !second.startsWith("-")) return [`page ${second}`, rest];
  return [first, argv.slice(1)];
}

export function parseTicketArgs(argv: string[]): TicketCommand {
  const [commandName, rest] = splitCommand(argv);
  if (commandName === undefined || HELP_FLAGS.includes(commandName)) return { kind: "help" };
  if (commandName === "help") return helpCommand(rest);
  if (rest.some((arg) => HELP_FLAGS.includes(arg))) {
    if (!commandDefinition(commandName)) throw usageError("UNKNOWN_COMMAND", `Unknown command "${commandName}".`);
    return { kind: "help", command: commandName };
  }
  return buildCommand(CommandInput.parse(commandName, rest));
}
