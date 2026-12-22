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
import { authHint, type Deployment } from "./deployment";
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
  ticketOutput,
  whoamiOutput,
} from "./output";
import { commandDiscoveryOutput, humanHelp } from "./registry";
import type { SessionTokens, StepLink, TicketRemote } from "./remote";
import type { TicketImages } from "./images";
import { TicketSessions, credentialError, type StaffAccess } from "./session";
import { readPageBundle } from "./pages";
import { readAskFile } from "./asks";
import { readStepCode } from "./step-code";
import { readStepPages, stepPageRequestId } from "./step-pages";
import { checkStepTarget, readPlanFile, stepsOutput } from "./steps";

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
};

type TicketCliOutcome = { exitCode: number; stdout: string; stderr: string };

/** Commands that need a deployment but not a staff session. */
type SessionCommand = Extract<TicketCommand, { kind: "login" | "logout" }>;
/**
 * Commands that run against a validated staff session. `create` is handled
 * separately because its idempotency key must exist before authentication, so a
 * failed run can still report which key was in play.
 */
type StaffCommand = Exclude<TicketCommand, { kind: "help" | "commands" | "login" | "logout" | "create" | "attach" | "ask" | "pagePublish" | "steps" }>;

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
    toError: () => conflictError("VERSION_CONFLICT", "The Ticket changed after it was read.", "Run `pnpm ticket get KEY-####`, then retry with its current version."),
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
    codes: ["PAGE_UPLOAD_EXPIRED", "PAGE_UPLOAD_INCOMPLETE", "PAGE_UPLOAD_BUSY", "PAGE_PUBLISH_UNKNOWN"],
    toError: () => remoteError("The page upload did not finish. Retry with the same --request-id."),
  },
  {
    codes: ["AUTH_REQUIRED"],
    toError: (target) => credentialError("SESSION_INVALID", "The saved Ticket session is no longer valid.", target),
  },
  {
    codes: ["ACCESS_UNAVAILABLE", "SIGN_IN_RESTART_REQUIRED", "IDENTITY_PENDING"],
    toError: (target) => credentialError("NOT_AUTHORIZED", "This account is not an active staff member. Sign in again with the invited Clerk account.", target),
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

export function classifyRemoteError(error: unknown, target: Deployment) {
  if (error instanceof TicketCliError) return error;
  const step = stepInputError(error);
  if (step) return step;
  const code = errorCode(error);
  for (const rule of REMOTE_ERROR_RULES) {
    if (code && rule.codes.includes(code)) return rule.toError(target);
  }
  if (code && SERVER_INPUT_ERROR_CODES.includes(code)) return mapInputError(new Error(code));
  return remoteError(code && /^[A-Z][A-Z0-9_]*$/.test(code)
    ? `The Convex deployment call failed (${code}).` : "The Convex deployment call failed.");
}

async function runSessionCommand(command: SessionCommand, sessions: TicketSessions, deps: TicketCliDeps) {
  const target = command.deployment;
  switch (command.kind) {
    case "logout":
      return logoutOutput(target, await sessions.logout(target));
    case "login":
      return loginOutput(target, await sessions.login(target, command.url));
    default:
      return unreachable(command);
  }
}

async function runStaffCommand(command: StaffCommand, access: StaffAccess, deps: TicketCliDeps) {
  const target = command.deployment;
  const { url, token, session } = access;
  const remote = deps.remote;
  switch (command.kind) {
    case "whoami":
      return whoamiOutput(target, url, session);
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
  const access = await sessions.requireStaff(command.deployment);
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

function succeed(stdout: string): TicketCliOutcome {
  return { exitCode: EXIT.ok, stdout, stderr: "" };
}

export async function runTicketCli(argv: string[], deps: TicketCliDeps): Promise<TicketCliOutcome> {
  // Kept outside the try so a failure can still report which deployment and
  // which idempotency key the run was using.
  let target: Deployment | undefined;
  let requestId: string | undefined;
  let cleanupUnknown = false;
  const onCleanupUnknown = () => { cleanupUnknown = true; };
  try {
    const command = parseTicketArgs(argv);
    if (command.kind === "help") return succeed(`${humanHelp(command.command)}\n`);
    if (command.kind === "commands") return succeed(jsonLine(commandDiscoveryOutput()));
    target = command.deployment;

    const sessions = new TicketSessions(deps);
    if (command.kind === "login" || command.kind === "logout") {
      return succeed(jsonLine(await runSessionCommand(command, sessions, deps)));
    }
    if (command.kind === "create") {
      const idempotencyKey = command.request.requestId ?? deps.newRequestId();
      requestId = idempotencyKey;
      if (command.dryRun) {
        const files = await deps.images.prepare(command.images);
        return succeed(jsonLine(dryRunOutput(target, command.request, idempotencyKey, files)));
      }
      const access = await sessions.requireStaff(target);
      const { url, token } = access;
      const created = await deps.remote.create(url, token, { ...command.request, requestId: idempotencyKey });
      if (command.images.length > 0) {
        created.ticket = await attachTicketImages({
          ref: { projectKey: created.ticket.projectKey!, ticketNumber: created.ticket.ticketNumber! },
          expectedVersion: created.ticket.version,
          images: command.images,
          requestId: idempotencyKey,
        }, access, deps, onCleanupUnknown);
      }
      return succeed(jsonLine(createOutput(target, created)));
    }
    if (command.kind === "attach") {
      requestId = command.requestId ?? deps.newRequestId();
      const access = await sessions.requireStaff(target);
      const attached = await attachTicketImages({ ...command, requestId }, access, deps, onCleanupUnknown);
      return succeed(jsonLine(attachmentOutput(target, attached, requestId)));
    }
    if (command.kind === "ask") {
      requestId = command.requestId ?? deps.newRequestId();
      return succeed(jsonLine(await sendQuestions(command, requestId, sessions, deps)));
    }
    if (command.kind === "steps") {
      const ticket = formatTicketNumber(command.ref.ticketNumber, command.ref.projectKey);
      const plan = command.plan === undefined ? undefined : await readPlanFile(command.plan);
      // Files are read and checked before signing in, so a mistake needs no session.
      const code = command.code && await Promise.all(command.code.map(readStepCode));
      const sets = command.pages && await readStepPages(command.pages, command.folder);
      if (plan || command.change) requestId = command.requestId ?? deps.newRequestId();
      const { url, token, session } = await sessions.requireStaff(target);
      const links: StepLink[] = [];
      // A typo or a plan that still waits is refused before any page is sent.
      if (sets) checkStepTarget(await deps.remote.readSteps(url, token, ticket), command.change!);
      for (const { bundle, pages } of sets ?? []) {
        const pageId = await deps.remote.publishStepPage(url, token, { ticket, requestId: await stepPageRequestId(ticket, session.email, bundle), bundle });
        links.push(...pages.map(page => ({ kind: "page" as const, pageId, ...page })));
      }
      links.push(...code ?? []);
      const saved = plan ? await deps.remote.saveSteps(url, token, { ticket, ...plan, requestId: requestId! }) : undefined;
      const updated = command.change ? await deps.remote.updateSteps(url, token, { ticket, ...command.change, ...(links.length ? { links } : {}), requestId: requestId! }) : undefined;
      return succeed(jsonLine(stepsOutput(target, await deps.remote.readSteps(url, token, ticket), { open: command.open, requestId, ...saved, ...updated })));
    }
    if (command.kind === "pagePublish") {
      requestId = command.requestId ?? deps.newRequestId();
      // Read and validate locally before authenticating, so file errors need no session.
      const bundle = await readPageBundle(command.source, command.entry);
      const access = await sessions.requireStaff(target);
      const ticket = formatTicketNumber(command.ref.ticketNumber, command.ref.projectKey);
      const page = await deps.remote.publishPage(access.url, access.token, { ticket, requestId, bundle });
      return succeed(jsonLine(pagePublishOutput(target, ticket, page)));
    }
    return succeed(jsonLine(await runStaffCommand(command, await sessions.requireStaff(target), deps)));
  } catch (error) {
    const failure = error instanceof TicketCliError
      ? error
      : target
        ? classifyRemoteError(error, target)
        : internalError(error instanceof Error ? error.message : String(error));
    return { exitCode: failure.exitCode, stdout: "", stderr: jsonLine(errorOutput(failure, target, requestId, cleanupUnknown ? { cleanup: { outcome: "unknown" } } : undefined)) };
  }
}
