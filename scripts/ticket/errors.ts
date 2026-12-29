/**
 * The CLI failure vocabulary: one error type, the exit codes it maps to, and the
 * translation from the Convex domain's validation codes.
 *
 * Everything else in the CLI — parser, adapters, orchestration — depends on this
 * module rather than on each other, so a code and its exit status are declared
 * exactly once.
 */

import { errorCode } from "../../shared/errors";
import { EXIT, inputError, TicketCliError } from "../../shared/ticket-errors";
import { MAX_DESCRIPTION_LENGTH, MAX_TITLE_LENGTH, MAX_URGENCY_SCORE, MIN_URGENCY_SCORE } from "../../shared/ticket-state";
import { MAX_REQUEST_ID_LENGTH } from "../../convex/ticket_requests";
import { PAGE_FILE_EXTENSIONS, PAGE_LIMITS } from "../../shared/ticket-pages";
import { ASK_LIMITS } from "../../shared/customer-asks";

const MIB = 1024 * 1024;

export { EXIT, inputError, TicketCliError };

const DISCOVERY_HINT = "Run `./ticket --help` or `./ticket commands`.";

/** The caller phrased the command wrong: exit 2. */
export function usageError(code: string, message: string) {
  return new TicketCliError(code, message, EXIT.usage, DISCOVERY_HINT);
}

/** Configuration, session, or authorization failure: exit 4. */
export function authError(code: string, message: string, hint?: string) {
  return new TicketCliError(code, message, EXIT.auth, hint);
}

/** Idempotency-key or optimistic-version conflict: exit 5. */
export function conflictError(code: string, message: string, hint: string) {
  return new TicketCliError(code, message, EXIT.conflict, hint);
}

/** The deployment could not be reached or answered with something unexpected: exit 6. */
export function remoteError(message: string) {
  return new TicketCliError("REMOTE_CALL_FAILED", message, EXIT.remote);
}

/** A CLI invariant broke, rather than the caller or the deployment: exit 1. */
export function internalError(message: string) {
  return new TicketCliError("INTERNAL_ERROR", message, EXIT.internal);
}

/**
 * Convex validation code to CLI code and flag-oriented message. The limits come
 * from the domain modules so a bound can never be described here and enforced
 * differently there.
 */
const INPUT_ERRORS: Record<string, { code: string; message: string }> = {
  REQUIRED_TICKET: { code: "TITLE_REQUIRED", message: "--title is required and cannot be blank." },
  TITLE_TOO_LONG: { code: "TITLE_TOO_LONG", message: `--title must be ${MAX_TITLE_LENGTH} characters or fewer.` },
  DESCRIPTION_TOO_LONG: { code: "DESCRIPTION_TOO_LONG", message: `--description must be ${MAX_DESCRIPTION_LENGTH} characters or fewer.` },
  INVALID_URGENCY_SCORE: { code: "INVALID_URGENCY", message: `--urgency must be a whole number from ${MIN_URGENCY_SCORE} to ${MAX_URGENCY_SCORE}, or none.` },
  INVALID_PLANNED_DAY: { code: "INVALID_READY", message: "--ready is a day from today to a year ahead, written 2027-01-14, or none." },
  PLANNED_TICKET_CLOSED: { code: "TICKET_RESOLVED", message: "The Ticket is resolved. Reopen it before setting a day." },
  PLANNED_REASON_TOO_LONG: { code: "WHY_TOO_LONG", message: "--why must be 200 characters or fewer." },
  REQUIRED_REQUEST_ID: { code: "REQUEST_ID_REQUIRED", message: "--request-id cannot be blank." },
  REQUEST_ID_TOO_LONG: { code: "REQUEST_ID_TOO_LONG", message: `--request-id must be ${MAX_REQUEST_ID_LENGTH} characters or fewer.` },
  INVALID_REQUEST_ID: { code: "INVALID_REQUEST_ID", message: "--request-id must not contain control characters." },
  IMAGE_INVALID: { code: "IMAGE_INVALID", message: "This image could not be decoded or exceeds the supported limits." },
  IMAGE_ANIMATION_UNSUPPORTED: { code: "IMAGE_ANIMATION_UNSUPPORTED", message: "This animation cannot be kept: animated AVIF is not supported and APNG must already fit 1920 × 1920. Use an animated GIF or WebP, or a still image." },
  IMAGE_FORMAT_UNSUPPORTED: { code: "IMAGE_FORMAT_UNSUPPORTED", message: "This image format cannot be decoded here (HEIC needs macOS); export it as JPEG or PNG and retry." },
  PAGE_IMAGE_INVALID: { code: "PAGE_IMAGE_INVALID", message: "A page image could not be decoded or exceeds the supported limits." },
  IMAGE_VIDEO_ONLY: { code: "IMAGE_TYPE_UNSUPPORTED", message: "--image accepts image files only." },
  MEDIA_LIMIT_EXCEEDED: { code: "IMAGE_LIMIT_EXCEEDED", message: "A Ticket can contain at most 10 images." },
  IMAGE_TOO_LARGE: { code: "IMAGE_SIZE_INVALID", message: "Each --image must be larger than zero and no more than 8 MB." },
  INVALID_FILE_METADATA: { code: "INVALID_IMAGE_SOURCE", message: "An image has invalid file metadata." },
  INVALID_MEDIA_REFERENCE: { code: "INVALID_IMAGE_SOURCE", message: "An image upload did not produce a valid HTTPS reference." },
  INVALID_PROJECT_KEY: { code: "INVALID_PROJECT", message: "--project must be 2-10 letters or digits, starting with a letter." },
  PROJECT_NOT_FOUND: { code: "PROJECT_NOT_FOUND", message: "No active Project has that key." },
  TICKET_NEEDS_CUSTOMER: { code: "TICKET_NEEDS_CUSTOMER", message: "Something was already said between the customer and staff here, so the Ticket keeps a customer. Name another one instead of none." },
  PROJECT_REQUIRED: { code: "PROJECT_REQUIRED", message: "More than one Project exists; pass --project with its key." },
  ASK_INVALID: { code: "ASK_INVALID", message: "The questions are not valid." },
  ASK_TOO_LARGE: { code: "ASK_TOO_LARGE", message: "The questions exceed the supported limits." },
  ASK_INCOMPLETE: { code: "ASK_INCOMPLETE", message: "Every question needs a prompt, and every option a label." },
  ASK_ANSWER_INCOMPLETE: { code: "ASK_ANSWER_INCOMPLETE", message: "A required question has no answer." },
  ASK_UNAVAILABLE: { code: "ASK_UNAVAILABLE", message: "Questions are not available here. The Ticket must be active and have a customer owner." },
  ASK_LIMIT: { code: "ASK_LIMIT", message: `A Ticket can have at most ${ASK_LIMITS.openPerTicket} open asks, ${ASK_LIMITS.draftsPerTicket} drafts and ${ASK_LIMITS.asksPerTicket} asks in total.` },
  ASK_PAGE_PRIVATE: { code: "ASK_PAGE_PRIVATE", message: "These questions belong to a page. Run page share to send them." },
  ASK_REMINDED: { code: "ASK_REMINDED", message: "A reminder was already sent in the last 24 hours." },
  ASK_WITHDRAWN: { code: "ASK_WITHDRAWN", message: "These questions were withdrawn." },
  ASK_LOCKED: { code: "ASK_LOCKED", message: "These answers can no longer change." },
  TICKET_RESOLVED: { code: "TICKET_RESOLVED", message: "The Ticket is resolved. Reopen it before sending questions." },
  PAGE_FILES_REQUIRED: { code: "PAGE_FILES_REQUIRED", message: "The page has no files to publish." },
  PAGE_FILE_LIMIT: { code: "PAGE_FILE_LIMIT", message: `A page can contain at most ${PAGE_LIMITS.maxFiles} files.` },
  PAGE_TOO_LARGE: { code: "PAGE_TOO_LARGE", message: `A page can contain at most ${PAGE_LIMITS.maxTotalBytes / MIB} MiB of files.` },
  PAGE_PATH_INVALID: { code: "PAGE_PATH_INVALID", message: "A file path is not a safe relative path inside the page." },
  PAGE_PATH_DUPLICATE: { code: "PAGE_PATH_DUPLICATE", message: "Two files resolve to the same path." },
  PAGE_FILE_TYPE_UNSUPPORTED: { code: "PAGE_FILE_TYPE_UNSUPPORTED", message: `Pages accept only ${PAGE_FILE_EXTENSIONS.join(", ")} files.` },
  PAGE_FILE_INVALID: { code: "PAGE_FILE_INVALID", message: "A page file has invalid metadata." },
  PAGE_ENTRY_INVALID: { code: "PAGE_ENTRY_INVALID", message: "--entry must name an .html or .htm file inside the page." },
  PAGE_FORM_INVALID: { code: "PAGE_FORM_INVALID", message: "The page upload request was malformed." },
  PAGE_LIMIT_REACHED: { code: "PAGE_LIMIT_REACHED", message: `A Ticket can have at most ${PAGE_LIMITS.maxPagesPerTicket} pages; revoke one first.` },
  PAGE_TEMPLATE_LIMIT_REACHED: { code: "PAGE_TEMPLATE_LIMIT_REACHED", message: `A Ticket can have at most ${PAGE_LIMITS.maxTemplatePagesPerTicket} template pages; revoke one first.` },
  PAGE_ANSWERED: { code: "PAGE_ANSWERED", message: "The customer has answered on this page, so it cannot be replaced, taken back or removed. Publish a new page." },
  PAGE_ASK_OPEN: { code: "PAGE_ASK_OPEN", message: "The customer is reading the questions of this plan, and the new version asks something else. Take the page back first: page share --with staff." },
  PAGE_REPLACE_KIND: { code: "PAGE_REPLACE_KIND", message: "The page to replace is made with another template. Check the page id with page list." },
  PAGE_PRICE_SHARED: { code: "PAGE_PRICE_SHARED", message: "Anyone with the link can open this page, and the new version shows a price. Publish it as a new page, or take this one back first." },
  PAGE_CONTENT_INVALID: { code: "PAGE_CONTENT_INVALID", message: "The deployment refused the content file. Run `./ticket page check` on it." },
  PAGE_STEP_LIMIT_REACHED: { code: "PAGE_STEP_LIMIT_REACHED", message: `Steps of one Ticket can show at most ${PAGE_LIMITS.maxStaffPagesPerTicket} pages; put several HTML files in one --pages folder.` },
};

/** The validation codes a remote call can also report, for error classification. */
export const SERVER_INPUT_ERROR_CODES = Object.keys(INPUT_ERRORS);

/** Step codes carry their own sentence, because only the plan knows the nearest valid word. */
const STEP_ERRORS: Record<string, string> = {
  STEP_PLAN_MISSING: "This Ticket has no steps yet. Send a plan with --plan steps.json.",
  STEP_PLAN_NOT_APPROVED: "Staff have not approved this plan yet, so no step can start.",
  TICKET_RESOLVED: "This Ticket is resolved. Its steps can be read but not changed.",
};

export function stepInputError(error: unknown) {
  const code = errorCode(error);
  if (!code) return undefined;
  if (STEP_ERRORS[code]) return inputError(code, STEP_ERRORS[code]);
  const data = error && typeof error === "object" && "data" in error ? error.data : undefined;
  const detail = data && typeof data === "object" && "detail" in data && typeof data.detail === "string" ? data.detail : undefined;
  return code.startsWith("STEP_") && detail ? inputError(code, detail) : undefined;
}

export function mapInputError(error: unknown) {
  const step = stepInputError(error);
  if (step) return step;
  const serverCode = error instanceof Error ? error.message : String(error);
  const known = INPUT_ERRORS[serverCode];
  return known
    ? inputError(known.code, known.message)
    : inputError(serverCode, `Invalid Ticket input: ${serverCode}.`);
}

/**
 * Runs a domain validator and re-labels its thrown code as CLI input failure,
 * so every validated flag reports through the same table.
 */
export function validated<T>(read: () => T): T {
  try {
    return read();
  } catch (error) {
    throw mapInputError(error);
  }
}
