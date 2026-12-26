import { ConvexError } from "convex/values";
import { errorCode } from "../../shared/errors";
import { definitiveUploadRejection, reconcileUploadWrite } from "../../shared/upload-receipt";
/**
 * Command orchestration: turn one parsed command into one JSON line and one exit
 * code, and turn any failure into the single-object stderr contract.
 *
 * Parsing lives in `cli.ts`, JSON shapes in `output.ts`, deployment calls behind
 * `TicketRemote`, and session policy in `TicketSessions`; this module only
 * decides the order those are used in.
 */

import { formatTicketNumber } from "../../shared/ticket-numbers";
import { createHash } from "node:crypto";
import { parseTicketArgs, type TicketCommand, type TicketRef } from "./cli";
import type { ConfigStore } from "./config";
import { authHint, inviteHint, type Deployment } from "./deployment";
import {
  authError,
  conflictError,
  EXIT,
  inputError,
  internalError,
  mapInputError,
  remoteError,
  SERVER_INPUT_ERROR_CODES,
  stepInputError,
  TicketCliError,
  usageError,
} from "./errors";
import type { CredentialStore } from "./keychain";
import {
  createOutput,
  answersOutput,
  askOutput,
  attachmentOutput,
  dryRunOutput,
  errorOutput,
  jsonLine,
  listOutput,
  loginOutput,
  logoutOutput,
  pageListOutput,
  pagePublishOutput,
  pageRevokeOutput,
  pageShareOutput,
  ticketOutput,
  whoamiOutput,
} from "./output";
import { commandDiscoveryOutput, humanHelp } from "./registry";
import type { SessionTokens, StepLink, TicketRemote } from "./remote";
import type { TicketImages } from "./images";
import { callWithKey, keyUnsupported, ticketKey } from "./key";
import { LOCAL_SETUP_HINT, TicketSessions, credentialError, type StaffAccess } from "./session";
import { readAskFile } from "./asks";
import { readStepCode } from "./step-code";
import { readStepPages, stepPageRequestId } from "./step-pages";
import { checkStepTarget, readPlanFile, stepsOutput } from "./steps";
import { requireNoOpenStudy } from "./study-folder";
import type { StudyPictures } from "./study-pictures";

export type TicketCliDeps = {
  remote: TicketRemote;
  config: ConfigStore;
  credentials: CredentialStore;
  /** Named interactive sign-in; returns the new session tokens or null. */
  signIn: (url: string) => Promise<SessionTokens | null>;
  newRequestId: () => string;
  now: () => number;
  env: NodeJS.ProcessEnv;
  images: TicketImages;
  /** Folder of this checkout's studies. While one is open, nothing changes a Ticket. */
  studies?: string;
  /** Opens the pictures of Tickets for `study --pictures`. */
  pictures?: StudyPictures;
};

type TicketCliOutcome = { exitCode: number; stdout: string; stderr: string };

/**
 * Commands that only need a deployment call. Retryable writes are handled
 * separately because their idempotency key must exist before authentication, so
 * a failed run can still report which key was in play.
 */
type StaffCommand = Exclude<TicketCommand, { kind: "help" | "commands" | "login" | "logout" | "whoami" | "create" | "attach" | "ask" | "pagePublish" | "pageShare" | "pageGet" | "steps" | "pageNew" | "pageCheck" | "pageNames" | "pageGrab" }>;

function uploadRequestId(requestId: string) {
  return createHash("sha256").update(`ticket-images\0${requestId}`).digest("hex");
}

function sameFileMetadata(file: File, media: { name: string; size: number; type: string }) {
  return file.name === media.name && file.size === media.size && file.type === media.type;
}

async function attachTicketImages(
  input: { ref: TicketRef; expectedVersion: number; images: string[]; requestId: string },
  access: StaffAccess,
  deps: TicketCliDeps,
  onCleanupUnknown: () => void,
) {
  const current = await deps.remote.get(access.url, access.token, input.ref, false);
  if (!current) throw inputError("TICKET_NOT_FOUND", "The Ticket does not exist or is not available for this operation.");
  const files = await deps.images.prepare(input.images);
  const intent = await reconcileUploadWrite(() => deps.remote.createUploadIntent(access.url, access.token, {
    requestId: uploadRequestId(input.requestId),
    files: files.map((file) => ({ name: file.name, size: file.size, type: file.type })),
  }));
  const reusable = [...intent.uploadedFiles];
  const resolved = files.map((file) => {
    const index = reusable.findIndex((media) => sameFileMetadata(file, media));
    if (index < 0) return undefined;
    return reusable.splice(index, 1)[0];
  });
  try {
    // Record each provider result before starting another upload, so a partial
    // failure cannot discard receipts for other successfully uploaded files.
    for (let index = 0; index < files.length; index++) {
      if (resolved[index]) continue;
      const [file] = await deps.images.upload([files[index]]);
      if (!file) throw internalError("The image upload result did not match the requested files.");
      await reconcileUploadWrite(() => deps.remote.recordUploadedFile(access.url, { token: access.token, intentId: intent.intentId, secret: intent.secret, file }));
      resolved[index] = file;
    }
    const media = resolved.filter((item): item is NonNullable<typeof item> => item !== undefined);
    await reconcileUploadWrite(() => deps.remote.attachImages(access.url, access.token, {
      id: current._id,
      expectedVersion: input.expectedVersion,
      requestId: input.requestId,
      intentId: intent.intentId,
      secret: intent.secret,
      media,
    }));
  } catch (error) {
    if (definitiveUploadRejection(error)) {
      // The mutation reserves only this intent's unattached keys. It also
      // reconciles an attachment which committed before its response was lost.
      try { await deps.remote.cancelUploadIntent(access.url, access.token, { intentId: intent.intentId, secret: intent.secret }); }
      catch { onCleanupUnknown(); }
    }
    throw error;
  }
  // Attachment is committed. A failed read cannot authorize cancellation or replay the write.
  const attached = await deps.remote.get(access.url, access.token, input.ref, false);
  if (!attached) throw inputError("TICKET_NOT_FOUND", "The Ticket does not exist or is not available for this operation.");
  return attached;
}

async function requireTicket(remote: TicketRemote, access: StaffAccess, ref: TicketRef) {
  const ticket = await remote.get(access.url, access.token, ref, false);
  if (!ticket) throw inputError("TICKET_NOT_FOUND", `Ticket ${formatTicketNumber(ref.ticketNumber, ref.projectKey)} was not found.`);
  return ticket;
}

function unreachable(command: never): never {
  const { kind } = command as { kind: string };
  throw internalError(`Unsupported Ticket command "${kind}".`);
}

/**
 * Convex reports domain failures as thrown errors whose text carries a stable
 * code. Order matters: the first matching rule wins, and generic remote failure
 * is the fallback.
 */
const REMOTE_ERROR_RULES: ReadonlyArray<{ codes: string[]; toError: (target: Deployment) => TicketCliError }> = [
  {
    codes: ["REQUEST_ID_CONFLICT"],
    toError: () => conflictError("REQUEST_ID_CONFLICT", "This request id already created a different Ticket.", "Use a new --request-id for different content."),
  },
  {
    codes: ["VERSION_CONFLICT"],
    toError: () => conflictError("VERSION_CONFLICT", "The Ticket changed after it was read.", "Run `./ticket get KEY-####`, then retry with its current version."),
  },
  {
    codes: ["UPLOAD_REQUEST_CONFLICT"],
    toError: () => conflictError("UPLOAD_REQUEST_CONFLICT", "This request id was already used with different images.", "Use the same --request-id only when retrying the same images."),
  },
  {
    codes: ["ASK_CONFLICT"],
    toError: () => conflictError("ASK_CONFLICT", "The questions changed after they were saved.", "Review the draft on the Ticket, then send it there."),
  },
  {
    codes: ["PAGE_REQUEST_CONFLICT"],
    toError: () => conflictError("PAGE_REQUEST_CONFLICT", "This request id was already used for a different page.", "Use the same --request-id only when retrying the same files."),
  },
  {
    codes: ["PAGE_REVOKED"],
    toError: () => conflictError("PAGE_REVOKED", "The page for this request id was revoked.", "Publish again with a new --request-id."),
  },
  {
    codes: ["PAGE_UNAVAILABLE"],
    toError: () => inputError("PAGE_NOT_FOUND", "The page does not exist on this Ticket or is no longer published."),
  },
  {
    codes: ["PAGE_TEMPLATES_MISSING"],
    toError: () => new TicketCliError("DEPLOYMENT_OUTDATED", "This deployment cannot take template pages yet.", EXIT.remote, "Deploy the current Convex functions. HTML pages work as before."),
  },
  {
    codes: ["PAGE_HOST_NOT_CONFIGURED"],
    toError: target => new TicketCliError("PAGE_HOST_NOT_CONFIGURED", "This deployment has no place for the files of template pages yet.", EXIT.auth,
      target === "local" ? "Start this checkout with `pnpm dev`; it also starts the page Worker." : "Set PAGE_FILES_URL and PAGE_FILES_SECRET, see docs/page-files.md."),
  },
  {
    codes: ["PAGE_NO_CUSTOMER"],
    toError: () => inputError("PAGE_NO_CUSTOMER", "This Ticket has no customer. Use --with link, or leave the page with staff."),
  },
  {
    codes: ["PAGE_UPLOAD_EXPIRED", "PAGE_UPLOAD_INCOMPLETE", "PAGE_UPLOAD_BUSY", "PAGE_PUBLISH_UNKNOWN"],
    toError: () => remoteError("The page upload did not finish. Retry with the same --request-id."),
  },
  {
    codes: ["AUTH_REQUIRED"],
    toError: (target) => credentialError("SESSION_INVALID", "The saved Ticket session is no longer valid.", target),
  },
  {
    codes: ["ACCESS_UNAVAILABLE", "SIGN_IN_RESTART_REQUIRED", "IDENTITY_PENDING"],
    toError: (target) => authError("NOT_AUTHORIZED", "This account is not an active staff member.", inviteHint(target)),
  },
  {
    codes: ["LOCAL_FIXTURES_DISABLED"],
    toError: () => authError("SIGN_IN_FAILED", "The local backend has no sample data yet.", LOCAL_SETUP_HINT),
  },
  {
    codes: ["SESSION_EXPIRED"],
    toError: (target) => credentialError("SESSION_EXPIRED", "The saved Ticket session is expired or no longer valid.", target),
  },
  {
    codes: ["STAFF_ONLY"],
    toError: (target) => authError("NOT_AUTHORIZED", "This command requires a staff session.", authHint(target)),
  },
  {
    codes: ["TICKET_UNAVAILABLE"],
    toError: () => inputError("TICKET_NOT_FOUND", "The Ticket does not exist or is not available for this operation."),
  },
];

/**
 * The agent operations name the Ticket at fault and say how to correct the call,
 * so their text replaces the generic message. Exit codes stay with the rules.
 */
function explainedError(error: unknown, code: string | undefined, target: Deployment) {
  const data = error instanceof ConvexError ? error.data as { detail?: unknown; ref?: unknown } | null : null;
  if (!code || !data || typeof data !== "object") return null;
  const ref = typeof data.ref === "string" ? `${data.ref}: ` : "";
  if (typeof data.detail !== "string" && !ref) return null;
  const base = REMOTE_ERROR_RULES.find(rule => rule.codes.includes(code))?.toError(target)
    ?? (SERVER_INPUT_ERROR_CODES.includes(code) ? mapInputError(new Error(code)) : inputError(code, `Refused with ${code}.`));
  return new TicketCliError(base.code, `${ref}${typeof data.detail === "string" ? data.detail : base.message}`, base.exitCode, base.hint);
}

const MISSING_FUNCTION = /Could not find public function/;

export function classifyRemoteError(error: unknown, target: Deployment) {
  if (error instanceof TicketCliError) return error;
  const step = stepInputError(error);
  if (step) return step;
  const code = errorCode(error);
  const explained = explainedError(error, code, target);
  if (explained) return explained;
  for (const rule of REMOTE_ERROR_RULES) {
    if (code && rule.codes.includes(code)) return rule.toError(target);
  }
  if (code && SERVER_INPUT_ERROR_CODES.includes(code)) return mapInputError(new Error(code));
  if (error instanceof Error && MISSING_FUNCTION.test(error.message)) {
    return new TicketCliError("DEPLOYMENT_OUTDATED", "This deployment does not have the agent Ticket functions yet.", EXIT.remote,
      "Deploy the current Convex functions. Until then `list`, `get`, `update` and `status` work with --format json, and `create` works as usual.");
  }
  if (error instanceof TypeError && error.message === "fetch failed") {
    return new TicketCliError("DEPLOYMENT_UNREACHABLE", "The deployment did not answer.", EXIT.remote,
      target === "local" ? "Start this checkout's backend with `pnpm dev:convex`." : "Check the network, then retry the same command.");
  }
  return remoteError(code && /^[A-Z][A-Z0-9_]*$/.test(code)
    ? `The Convex deployment call failed (${code}).` : "The Convex deployment call failed.");
}

async function runStaffCommand(command: StaffCommand, access: StaffAccess, deps: TicketCliDeps) {
  const target = command.deployment;
  const { url, token } = access;
  const remote = deps.remote;
  switch (command.kind) {
    case "list":
      return listOutput(target, await remote.list(url, token, command.projectKey, command.includeArchived));
    case "get": {
      const ticket = await remote.get(url, token, command.ref, command.includeArchived);
      if (!ticket) {
        throw inputError("TICKET_NOT_FOUND", `Ticket ${formatTicketNumber(command.ref.ticketNumber, command.ref.projectKey)} was not found.`);
      }
      return ticketOutput(target, ticket);
    }
    case "update":
      return ticketOutput(target, await remote.update(url, token, command));
    case "status":
      return ticketOutput(target, await remote.changeStatus(url, token, command));
    case "archive":
      return ticketOutput(target, await remote.archive(url, token, command.ref, command.expectedVersion));
    case "restore":
      return ticketOutput(target, await remote.restore(url, token, command.ref, command.expectedVersion));
    case "answers": {
      const ticket = await requireTicket(remote, access, command.ref);
      return answersOutput(target, formatTicketNumber(ticket.ticketNumber, ticket.projectKey), await remote.listAsks(url, token, ticket._id));
    }
    case "pageList": {
      const ticket = await requireTicket(remote, access, command.ref);
      return pageListOutput(target, formatTicketNumber(ticket.ticketNumber, ticket.projectKey), await remote.listPages(url, token, ticket._id));
    }
    case "pageRevoke": {
      const ticket = await requireTicket(remote, access, command.ref);
      const pages = await remote.listPages(url, token, ticket._id);
      if (!pages.some(page => page.pageId === command.pageId)) throw inputError("PAGE_NOT_FOUND", "The page does not exist on this Ticket or is no longer published.");
      return pageRevokeOutput(target, formatTicketNumber(ticket.ticketNumber, ticket.projectKey), command.pageId, await remote.revokePage(url, token, command.pageId));
    }
    default:
      return unreachable(command);
  }
}

async function sendQuestions(command: Extract<TicketCommand, { kind: "ask" }>, requestId: string, sessions: TicketSessions, deps: TicketCliDeps) {
  // Read and validate locally before authenticating, so file errors need no session.
  if (command.neededBy !== undefined && command.neededBy < deps.now()) {
    throw inputError("INVALID_NEEDED_BY", "--needed-by cannot be in the past.");
  }
  const file = await readAskFile(command.file);
  const access = await sessions.access(command.deployment);
  const ticket = await requireTicket(deps.remote, access, command.ref);
  try {
    const saved = await deps.remote.saveAsk(access.url, access.token, {
      id: ticket._id, ...file, requestId, ...(command.neededBy === undefined ? {} : { neededBy: command.neededBy }),
    });
    // A retry after a lost response finds the ask already sent.
    const state = command.send && saved.state === "draft"
      ? await deps.remote.sendAsk(access.url, access.token, saved.id, saved.revision) : saved.state;
    return askOutput(command.deployment, formatTicketNumber(ticket.ticketNumber, ticket.projectKey), { id: saved.id, state }, requestId);
  } catch (error) {
    if (errorCode(error) !== "REQUEST_ID_CONFLICT") throw error;
    throw conflictError("REQUEST_ID_CONFLICT", "This request id already saved different questions.", "Use a new --request-id for different questions.");
  }
}

async function runSteps(command: Extract<TicketCommand, { kind: "steps" }>, deps: TicketCliDeps, trace: RunTrace, sessions: TicketSessions) {
  const target = command.deployment;
  const ticket = formatTicketNumber(command.ref.ticketNumber, command.ref.projectKey);
  const plan = command.plan === undefined ? undefined : await readPlanFile(command.plan);
  // Files are read and checked before signing in, so a mistake needs no session.
  const code = command.code && await Promise.all(command.code.map(readStepCode));
  const sets = command.pages && await readStepPages(command.pages, command.folder);
  const requestId = plan || command.change ? trace.requestId = command.requestId ?? deps.newRequestId() : undefined;
  const links: StepLink[] = [];
  if (sets) {
    // The page request id is scoped to the account, so only pages need the identity read.
    const { url, token, session } = await sessions.describe(target);
    // A typo or a plan that still waits is refused before any page is sent.
    checkStepTarget(await deps.remote.readSteps(url, token, ticket), command.change!);
    for (const { bundle, pages } of sets) {
      const pageId = await deps.remote.publishStepPage(url, token, { ticket, requestId: await stepPageRequestId(ticket, session.email, bundle), bundle });
      links.push(...pages.map(page => ({ kind: "page" as const, pageId, ...page })));
    }
  }
  links.push(...code ?? []);
  const { url, token } = await sessions.access(target);
  const saved = plan ? await deps.remote.saveSteps(url, token, { ticket, ...plan, requestId: requestId! }) : undefined;
  const updated = command.change ? await deps.remote.updateSteps(url, token, { ticket, ...command.change, ...(links.length ? { links } : {}), requestId: requestId! }) : undefined;
  return stepsOutput(target, await deps.remote.readSteps(url, token, ticket), { open: command.open, requestId, ...saved, ...updated });
}

/** A command that reaches the deployment, after parsing. */
export type LiveTicketCommand = Exclude<TicketCommand, { kind: "help" | "commands" | "pageNew" | "pageCheck" | "pageNames" | "pageGrab" }>;

/** The steps of a Ticket, read only when a page follows them. */
const stepsReader = (deps: TicketCliDeps, sessions: TicketSessions, { deployment, ref }: { deployment: Deployment; ref: TicketRef }) => async () => {
  if (ticketKey(deps.env)) throw keyUnsupported("page check --ticket");
  const { url, token } = await sessions.access(deployment);
  return await deps.remote.readSteps(url, token, formatTicketNumber(ref.ticketNumber, ref.projectKey));
};

/** Template pages are made on this computer: no session, no deployment. Only `page check --ticket` reads the steps of a Ticket. */
async function runPageTemplate(command: Extract<TicketCommand, { kind: "pageNew" | "pageCheck" | "pageNames" | "pageGrab" }>, deps: TicketCliDeps) {
  const pages = await import("./page-template");
  return { ok: true as const, ...await (command.kind === "pageNew" ? pages.newPage(command.template, command.folder, command.ownPictures) : command.kind === "pageCheck" ? pages.checkPage(command.file, { ...command, ...(command.from ? { steps: stepsReader(deps, new TicketSessions(deps), command.from) } : {}) }) : command.kind === "pageNames" ? pages.pageNames(command.address, command) : pages.pageGrab(command.address, command)) };
}

/** What a failed run must still report so the caller can retry it safely. */
export type RunTrace = { requestId?: string; cleanupUnknown?: boolean };

function changesTickets(command: LiveTicketCommand) {
  switch (command.kind) {
    case "login": case "logout": case "whoami": case "list": case "get": case "answers": case "pageList": case "pageGet": return false;
    case "create": return !command.dryRun;
    case "steps": return command.plan !== undefined || command.change !== undefined;
    default: return true;
  }
}

/** Runs one parsed command and returns its JSON contract object. Failures are thrown unclassified. */
export async function executeTicketCommand(command: LiveTicketCommand, deps: TicketCliDeps, trace: RunTrace = {}, sessions = new TicketSessions(deps)): Promise<object> {
  const target = command.deployment;
  if (changesTickets(command)) requireNoOpenStudy(deps.studies, deps.now());
  const onCleanupUnknown = () => { trace.cleanupUnknown = true; };
  // Signing in and out still manages the saved session while a key is set.
  const key = command.kind === "login" || command.kind === "logout" ? undefined : ticketKey(deps.env);
  if (key && (command.kind !== "create" || command.images.length)) throw keyUnsupported(command.kind === "create" ? "create --image" : command.kind);
  switch (command.kind) {
    case "login":
      return loginOutput(target, await sessions.login(target, command.url));
    case "logout":
      return logoutOutput(target, await sessions.logout(target));
    case "whoami": {
      const { url, session } = await sessions.describe(target);
      return whoamiOutput(target, url, session);
    }
    case "create": {
      const requestId = trace.requestId = command.request.requestId ?? deps.newRequestId();
      if (command.dryRun) {
        const files = command.images.length ? await deps.images.prepare(command.images) : [];
        return dryRunOutput(target, command.request, requestId, files);
      }
      if (key) return createOutput(target, await callWithKey(deps, target, key, "create", { ...command.request, requestId }));
      const access = await sessions.access(target);
      const created = await deps.remote.create(access.url, access.token, { ...command.request, requestId });
      if (command.images.length > 0) {
        created.ticket = await attachTicketImages({
          ref: { projectKey: created.ticket.projectKey!, ticketNumber: created.ticket.ticketNumber! },
          expectedVersion: created.ticket.version,
          images: command.images,
          requestId,
        }, access, deps, onCleanupUnknown);
      }
      return createOutput(target, created);
    }
    case "attach": {
      const requestId = trace.requestId = command.requestId ?? deps.newRequestId();
      const access = await sessions.access(target);
      return attachmentOutput(target, await attachTicketImages({ ...command, requestId }, access, deps, onCleanupUnknown), requestId);
    }
    case "ask": {
      const requestId = trace.requestId = command.requestId ?? deps.newRequestId();
      return await sendQuestions(command, requestId, sessions, deps);
    }
    case "steps":
      return await runSteps(command, deps, trace, sessions);
    case "pagePublish": {
      const requestId = trace.requestId = command.requestId ?? deps.newRequestId();
      const ticket = formatTicketNumber(command.ref.ticketNumber, command.ref.projectKey);
      if (/\.json$/i.test(command.source)) {
        if (command.entry !== undefined) throw usageError("PAGE_ENTRY_UNUSED", "--entry is for a folder with HTML files. A template page has one content file.");
        const [{ readTemplatePage }, { problemLines }, { pageQuestions }] = await Promise.all([import("./page-template"), import("../../shared/page-templates/parse"), import("../../shared/page-questions")]);
        const { page, source, pictures, designs, warnings, changed } = await readTemplatePage(command.source, { ...command, steps: stepsReader(deps, sessions, { deployment: target, ref: command.ref }) });
        const access = await sessions.access(target);
        return pagePublishOutput(target, ticket, await deps.remote.publishTemplate(access.url, access.token, { ticket, requestId, source, pictures, designs, ...(command.replace === undefined ? {} : { replace: command.replace }) }),
          { warnings: problemLines(warnings), questions: pageQuestions(page)?.questions.length, replaced: command.replace !== undefined, changed });
      }
      if (command.replace !== undefined || command.retake) throw usageError("PAGE_TEMPLATE_ONLY", "--replace and --retake are for a template's .json content file. Publish an HTML page again and revoke the old one.");
      // Read and validate locally before authenticating, so file errors need no session.
      const { readPageBundle } = await import("./pages");
      const bundle = await readPageBundle(command.source, command.entry);
      const access = await sessions.access(target);
      return pagePublishOutput(target, ticket, await deps.remote.publishPage(access.url, access.token, { ticket, requestId, bundle }));
    }
    case "pageGet": {
      const access = await sessions.access(target), ticket = await requireTicket(deps.remote, access, command.ref);
      const { picture, ...source } = await deps.remote.readPage(access.url, access.token, { id: ticket._id, ticket: formatTicketNumber(ticket.ticketNumber, ticket.projectKey), pageId: command.pageId });
      return { ok: true as const, deployment: target, pageId: command.pageId, ...await (await import("./page-template")).writePage(source, command.out, picture) };
    }
    case "pageShare": {
      const requestId = trace.requestId = command.requestId ?? deps.newRequestId();
      const access = await sessions.access(target), { remote } = deps;
      const ticket = await requireTicket(remote, access, command.ref);
      const { page, changed, told, askId } = await remote.sharePage(access.url, access.token, { id: ticket._id, pageId: command.pageId, audience: command.audience, requestId,
        ...(command.message === undefined ? {} : { message: command.message }) });
      return pageShareOutput(target, formatTicketNumber(ticket.ticketNumber, ticket.projectKey), page, { changed, told, ...(askId ? { ask: askId } : {}), requestId });
    }
    default:
      return await runStaffCommand(command, await sessions.access(target), deps);
  }
}

/** The JSON contract: one object on stdout, or one error object on stderr. */
export async function runTicketCli(argv: string[], deps: TicketCliDeps): Promise<TicketCliOutcome> {
  // Kept outside the try so a failure can still report which deployment and
  // which idempotency key the run was using.
  let target: Deployment | undefined;
  const trace: RunTrace = {};
  try {
    const command = parseTicketArgs(argv);
    if (command.kind === "help") return succeed(`${humanHelp(command.command)}\n`);
    if (command.kind === "commands") return succeed(jsonLine(commandDiscoveryOutput()));
    if (command.kind === "pageCheck") target = command.from?.deployment;
    if (command.kind === "pageNew" || command.kind === "pageCheck" || command.kind === "pageNames" || command.kind === "pageGrab") return succeed(jsonLine(await runPageTemplate(command, deps)));
    target = command.deployment;
    return succeed(jsonLine(await executeTicketCommand(command, deps, trace)));
  } catch (error) {
    const failure = target ? classifyRemoteError(error, target) : asCliError(error);
    return { exitCode: failure.exitCode, stdout: "", stderr: jsonLine(errorOutput(failure, target, trace.requestId, trace.cleanupUnknown ? { cleanup: { outcome: "unknown" } } : undefined)) };
  }
}

function succeed(stdout: string): TicketCliOutcome {
  return { exitCode: EXIT.ok, stdout, stderr: "" };
}

function asCliError(error: unknown) {
  return error instanceof TicketCliError ? error : internalError(error instanceof Error ? error.message : String(error));
}
