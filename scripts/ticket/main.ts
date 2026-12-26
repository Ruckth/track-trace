/**
 * The command line agents use: compact text over the SDK. `--format json` hands
 * the same arguments to the stable JSON contract in `run.ts` instead.
 */
import { readFile } from "node:fs/promises";
import type { Deployment } from "./deployment";
import { EXIT, inputError, internalError, TicketCliError, usageError } from "./errors";
import { defaultDeps } from "./environment";
import { operationNamed, OPERATIONS, type Operation } from "../../shared/ticket-tools";
import { commandDefinition, usageFor } from "./registry";
import { runTicketCli } from "./run";
import { runScript } from "./script";
import { TicketClient, TicketError } from "./sdk";
import { commandText, errorText } from "../../shared/ticket-text";
import type { StudyInput } from "../../shared/ticket-study";

const PROGRAM = "./ticket";
type Described = Pick<Operation, "name" | "summary" | "fields">;
type Outcome = { exitCode: number; stdout: string; stderr: string };
type Parsed = Record<string, string | string[] | number | boolean | undefined>;

/** Session, image and page commands keep their established flags. */
const OTHER_COMMANDS = [
  ["attach <TICKET> --image <path|url> --expected-version <n>", "Add images to an existing Ticket."],
  ["study \"<question>\" [--since 24h]  |  study show", "A cheap sub agent reads 20 or more Tickets for you. See help study."],
  ["steps <TICKET> [target=state...] [--open] [--plan <steps.json>] [--say <text>] [--ask <question>]", "Read, plan or update the steps of a big Ticket. Prints JSON."],
  ["ask <TICKET> <questions.json> [--send] [--needed-by <date>]  |  answers <TICKET>", "Questions for the customer and their answers. Prints JSON. Send only when the user asked for it."],
  ["page new result <folder>  |  page check <file.json>", "Make a template page: an example to change, then pictures from the local app, every mistake at once, and one sheet to look at. See .agents/skills/ticket-page."],
  ["page names <address> [--tap <button:Name>]...", "The names on a screen of the local app, ready to copy into a content file."],
  ["page publish <TICKET> <file.json|html|folder>", "Publish a page on a Ticket. A template (.json) starts with staff only. --replace <id> puts it under the link of an older page; --retake looks at every screen again first."],
  ["page get <TICKET> --page <id> --out <folder>", "Write a published template page back into a folder, to change and publish again."],
  ["page share <TICKET> --page <id> --with customer|link|staff", "Choose who can open a template page. The customer gets a message at once; staff takes the page back."],
  ["page list <TICKET>  |  page revoke <TICKET> --page <id>", "List or withdraw published pages."],
  ["run <file.mjs|->", "Run JavaScript with `tt`, the SDK client, for loops and joins in one call."],
  ["login | whoami | logout", "Staff session in the macOS Keychain. Login opens the browser and waits up to 5 minutes for a person."],
] as const;
/** Earlier spellings that still work. */
const ALIASES: Record<string, { name: string; add?: string[] }> = {
  list: { name: "find" }, status: { name: "update" }, archive: { name: "update", add: ["--archive"] }, restore: { name: "update", add: ["--restore"] },
};

/** Prepares files for sub agents, so it is a command of this computer and no tool for remote apps. */
const STUDY: Described = {
  name: "study", summary: "Many Tickets read by a cheap sub agent that you start: this makes the file it reads. Then `study show` checks its answer and prints one short list. Best from about 20 Tickets.",
  fields: {
    question: { type: "string", positional: true, description: "In quotes. Without one, every Ticket is summed up: need, urgency, what is missing." },
    tickets: { type: "strings", positional: true, description: "Only these Tickets, instead of a filter." },
    status: operationNamed("find")!.fields.status, project: operationNamed("find")!.fields.project, assignee: operationNamed("find")!.fields.assignee,
    since: { type: "string", description: "Created in this period, for example 24h or 7d; then every status counts. Without it: open Tickets." },
    limit: { type: "integer", description: "Newest Tickets to read, 1-200; 100 by default." },
    "per-file": { type: "integer", description: "Most Tickets for each sub agent, 1-100; 100 by default." },
    pictures: { type: "boolean", description: "Also let the sub agent look at the first 2 pictures of each Ticket, up to 60. Needs a model that can see." },
  },
};
const commandNamed = (name: string): Described | undefined => name === STUDY.name ? STUDY : operationNamed(name);

function signature({ name, fields }: Described) {
  const parts = Object.entries(fields).map(([key, field]) => {
    if (field.positional) return field.required ? `<${key}${field.type === "strings" ? "..." : ""}>` : `[${key}]`;
    const flag = field.type === "boolean" ? `--${key}` : `--${key} <${field.values ? field.values.join("|") : field.type === "integer" ? "n" : key}>`;
    return field.required ? flag : `[${flag}]${field.type === "strings" ? "..." : ""}`;
  });
  return [name === "home" ? "" : name, ...parts].filter(Boolean).join(" ");
}

function helpText(command?: string, under?: string) {
  const definition = under && !under.startsWith("-") ? commandDefinition(`${command} ${under}`) : undefined;
  if (definition) return [usageFor(definition), definition.summary, ...[...definition.arguments, ...definition.options].map(item => `  ${item.name}${"value" in item && item.value ? ` <${item.value}>` : ""}: ${item.description}`)].join("\n");
  const chosen = command && commandNamed(ALIASES[command]?.name ?? command);
  if (chosen) {
    return [`${PROGRAM} ${signature(chosen)}`, chosen.summary,
      ...Object.entries(chosen.fields).map(([key, field]) => `  ${field.positional ? key : `--${key}`}: ${field.description}`)].join("\n");
  }
  return [
    ...OPERATIONS.map(item => `${PROGRAM} ${signature(item)}`.trim() + `\n  ${item.summary}`),
    ...OTHER_COMMANDS.map(([usage, summary]) => `${PROGRAM} ${usage}\n  ${summary}`),
    "Any command: --local (this checkout's disposable backend), --prod (only when the user asks for production), --format json (stable JSON).",
    "A text value of - reads standard input, which avoids shell quoting.",
  ].join("\n");
}

const NEXT = [
  `Next: ${PROGRAM} find [words] [--status open] [--project KEY] [--assignee me]  |  ${PROGRAM} get <TICKET...>`,
  `      ${PROGRAM} update <TICKET...> [--status S] [--assignee me] [--tag T]  |  ${PROGRAM} help`,
].join("\n");

function parse(operation: Described, argv: string[]): Parsed {
  const values: Parsed = {};
  const words: string[] = [];
  const flags = Object.entries(operation.fields).filter(([, field]) => !field.positional).map(([key]) => `--${key}`);
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith("--")) { words.push(arg); continue; }
    const at = arg.indexOf("=");
    const name = arg.slice(2, at < 0 ? undefined : at);
    const field = Object.entries(operation.fields).find(([key]) => key === name)?.[1];
    if (!field) throw usageError("UNKNOWN_FLAG", `${operation.name} has no --${name}. It takes ${flags.join(", ") || "no flags"}.`);
    if (field.type === "boolean") {
      if (at >= 0) throw usageError("UNEXPECTED_VALUE", `--${name} does not take a value.`);
      values[name] = true;
      continue;
    }
    const value = at < 0 ? argv[index += 1] : arg.slice(at + 1);
    if (value === undefined || (at < 0 && value.startsWith("--"))) throw usageError("MISSING_VALUE", `--${name} requires a value.`);
    if (field.type === "strings") {
      // Tags, paths and URLs may contain commas; Project keys and statuses cannot.
      const items = name === "status" || name === "project" ? value.split(",").map(item => item.trim()).filter(Boolean) : [value];
      values[name] = [...(values[name] as string[] | undefined ?? []), ...items];
    } else if (values[name] !== undefined) throw usageError("DUPLICATE_FLAG", `--${name} was given more than once.`);
    else if (field.type === "integer") {
      if (!/^\d+$/.test(value)) throw usageError("INVALID_NUMBER", `--${name} needs a whole number.`);
      values[name] = Number(value);
    } else values[name] = value;
  }
  const positional = Object.entries(operation.fields).filter(([, field]) => field.positional);
  positional.forEach(([key, field], index) => {
    const taken = index === positional.length - 1 ? words.splice(0) : words.splice(0, 1);
    if (!taken.length) return;
    values[key] = field.type === "strings" ? taken.flatMap(word => word.split(",")).filter(Boolean) : taken.join(" ");
  });
  if (words.length) throw usageError("UNEXPECTED_ARGUMENT", `${operation.name} does not take "${words[0]}".`);
  for (const [key, field] of Object.entries(operation.fields)) {
    if (field.required && values[key] === undefined) throw usageError(`${key.replace(/-/g, "_").toUpperCase()}_REQUIRED`, `Usage: ${PROGRAM} ${signature(operation)}`);
    const allowed = field.values;
    const wrong = allowed && [values[key] ?? []].flat().find(value => !allowed.includes(String(value)));
    if (wrong !== undefined && wrong !== false) throw inputError(`INVALID_${key.toUpperCase()}`, `--${key} is one of: ${field.values!.join(", ")}.`);
  }
  return values;
}

async function readStdin() {
  let text = "";
  for await (const chunk of process.stdin.setEncoding("utf8")) text += chunk;
  return text;
}

/** `-` in any one text field reads standard input. */
async function fillFromStdin(operation: Described, input: Parsed, stdin: () => Promise<string>) {
  const piped = Object.keys(operation.fields).filter(key => operation.fields[key].type === "string" && input[key] === "-");
  if (piped.length > 1) throw usageError("STDIN_REUSED", "Only one value can come from standard input.");
  if (piped.length) input[piped[0]] = (await stdin()).trim();
}

const REFERENCE = /^[a-z][a-z0-9]{1,9}-\d+$/i;
async function study(args: string[], client: TicketClient, stdin: () => Promise<string>) {
  const { startedText, studyFollowUp } = await import("./study");
  const followUp = studyFollowUp(args, client.studyPlace);
  if (followUp !== undefined) return followUp;
  const input = parse(STUDY, args);
  await fillFromStdin(STUDY, input, stdin);
  const { question, tickets, "per-file": perFile, ...filter } = input as { question?: string; tickets?: string[]; "per-file"?: number } & StudyInput;
  // The question may be left out, so the first word can already be a Ticket.
  const first = question !== undefined && REFERENCE.test(question);
  const named = [...(first ? [question] : []), ...(tickets ?? [])];
  const word = named.find(item => !REFERENCE.test(item));
  if (word !== undefined) throw usageError("UNEXPECTED_ARGUMENT", `"${word}" is not a Ticket reference. Put the whole question in quotes.`);
  return startedText(await client.study(first ? undefined : question, { ...filter, perFile, ...(named.length ? { tickets: named } : {}) }));
}

/** Takes the options every command accepts out of argv. */
function globalOptions(argv: string[]) {
  const rest: string[] = [];
  let json = false;
  const targets: Deployment[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--prod" || arg === "--local") targets.push(arg.slice(2) as Deployment);
    else if (arg === "--format" || arg.startsWith("--format=")) {
      const value = arg === "--format" ? argv[index += 1] : arg.slice("--format=".length);
      if (value !== "json" && value !== "text") throw usageError("INVALID_FORMAT", "--format is text or json.");
      json = value === "json";
    } else rest.push(arg);
  }
  if (new Set(targets).size > 1) throw usageError("DEPLOYMENT_CONFLICT", "Use --prod or --local, not both.");
  return { rest, json, target: targets[0] ?? "dev" as Deployment };
}

type Contract = Record<string, never>;
/** Existing commands: the JSON contract does the work, then prints as text. */
async function contractText(argv: string[], target: Deployment): Promise<Outcome> {
  const outcome = await runTicketCli(target === "dev" ? argv : [...argv, `--${target}`], defaultDeps(target));
  if (outcome.exitCode) return { ...outcome, stderr: `${contractError(outcome.stderr)}\n` };
  const value = JSON.parse(outcome.stdout) as Contract;
  const render: Record<string, () => string> = {
    login: () => `signed in to ${value.deployment} until ${new Date(value.expiresAt).toISOString().slice(0, 10)}`,
    whoami: () => `${value.name ?? value.email} (${value.role}) on ${value.deployment} until ${new Date(value.expiresAt).toISOString().slice(0, 10)}`,
    logout: () => value.loggedOut ? `signed out of ${value.deployment}` : `there was no saved session for ${value.deployment}`,
    attach: () => commandText.attached(value as never),
    "page new": () => commandText.pageStarted(value as never),
    "page check": () => commandText.pageChecked(value as never),
    "page names": () => commandText.pageNames(value as never),
    "page grab": () => commandText.pageGrabbed(value as never),
    "page publish": () => commandText.published(value as never),
    "page get": () => commandText.pageWritten(value as never),
    "page list": () => commandText.pages(value as never),
    "page share": () => commandText.sharedPage(value as never),
    "page revoke": () => commandText.revoked(value as never),
  };
  const name = argv[0] === "page" ? `page ${argv[1]}` : argv[0];
  return { exitCode: EXIT.ok, stdout: `${render[name]?.() ?? outcome.stdout.trim()}\n`, stderr: "" };
}

function contractError(stderr: string) {
  const { details, ...error } = JSON.parse(stderr) as Parameters<typeof errorText>[0] & { details?: { cleanup: unknown } };
  return errorText({ ...error, cleanupUnknown: details?.cleanup !== undefined });
}

type MainDeps = { connect?: (target: Deployment) => TicketClient; stdin?: () => Promise<string> };

/** One run: text by default, the stable JSON contract with `--format json`. */
export async function ticketMain(argv: string[], deps: MainDeps = {}): Promise<Outcome> {
  const connect = deps.connect ?? (target => new TicketClient(target, defaultDeps(target)));
  const ok = (text: string): Outcome => ({ exitCode: EXIT.ok, stdout: `${text}\n`, stderr: "" });
  /** Kept when the script fails: it says which writes already happened. */
  const printed: string[] = [];
  try {
    const { rest, json, target } = globalOptions(argv);
    if (json) return await runTicketCli(target === "dev" ? rest : [...rest, `--${target}`], defaultDeps(target));
    const [first = "home", ...args] = rest;
    if (first === "help" || first === "--help" || first === "-h") return ok(helpText(args[0], args[1]));
    if (args.includes("--help") || args.includes("-h")) return ok(helpText(first, args[0]));
    if (first === "run") {
      if (args.length !== 1) throw usageError("SCRIPT_REQUIRED", `Usage: ${PROGRAM} run <file.mjs|->`);
      const source = args[0] === "-" ? await (deps.stdin ?? readStdin)() : await readFile(args[0], "utf8").catch(() => { throw inputError("SCRIPT_NOT_FOUND", `${args[0]} could not be read.`); });
      await runScript(source, connect(target), line => { printed.push(line); });
      return ok(printed.join("\n") || "done; the script printed and returned nothing");
    }
    if (first === STUDY.name) return ok(await study(args, connect(target), deps.stdin ?? readStdin));
    const alias = ALIASES[first];
    const operation = operationNamed(alias?.name ?? first);
    if (!operation) {
      const outcome = await contractText(rest, target);
      if (first !== "login" || outcome.exitCode) return outcome;
      // Signing in ends where work starts: totals, your Tickets and the next commands.
      const home = await ticketMain(target === "dev" ? [] : [`--${target}`], deps);
      return { ...outcome, stdout: `${outcome.stdout}${home.stdout || home.stderr}` };
    }
    const input = parse(operation, [...args, ...(alias?.add ?? [])]);
    await fillFromStdin(operation, input, deps.stdin ?? readStdin);
    const text = await operation.run(connect(target), input);
    return ok(operation.name === "home" ? `${text}\n${NEXT}` : text);
  } catch (error) {
    const failure = error instanceof TicketCliError ? error : internalError(error instanceof Error ? error.message : String(error));
    const trace = error instanceof TicketError ? { requestId: error.requestId, cleanupUnknown: error.cleanupUnknown } : {};
    return { exitCode: failure.exitCode, stdout: printed.map(line => `${line}\n`).join(""), stderr: `${errorText({ code: failure.code, message: failure.message, hint: failure.hint, ...trace })}\n` };
  }
}
