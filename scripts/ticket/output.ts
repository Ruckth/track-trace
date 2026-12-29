/**
 * Every byte the CLI prints to stdout or stderr is shaped here.
 *
 * The machine contract is one compact JSON object per run, with stable keys in a
 * stable order, so these builders are the only place a field name, key order, or
 * public status value is decided.
 */

import { answersData } from "../../shared/customer-asks";
import { isoDay } from "../../shared/planned-day";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import type { TicketContent } from "../../convex/ticket_requests";
import type { Deployment } from "./deployment";
import type { TicketCliError } from "./errors";
import type { CurrentSession, TicketAsk, TicketDocument, TicketPage, TicketPagePublishResult } from "./remote";
import { toPublicTicketStatus } from "../../shared/ticket-status-words";

/** One compact JSON object plus the trailing newline. */
export function jsonLine(payload: unknown) {
  return `${JSON.stringify(payload)}\n`;
}

export function ticketSummary(ticket: TicketDocument) {
  return {
    id: ticket._id,
    ticket: formatTicketNumber(ticket.ticketNumber, ticket.projectKey),
    ticketNumber: ticket.ticketNumber,
    project: ticket.projectKey,
    title: ticket.title,
    description: ticket.description,
    status: toPublicTicketStatus(ticket.status),
    version: ticket.version,
    archived: ticket.archivedAt !== undefined,
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt,
    ready: ticket.plannedFor === undefined ? null : isoDay(ticket.plannedFor),
    customer: ticket.customer?.name ?? null,
    customerPerson: ticket.customer?.person ?? null,
    origin: ticket.origin,
    createdVia: ticket.createdVia ?? null,
    mediaCount: ticket.media.length,
    annotationCount: ticket.annotations.length,
  };
}

export function ticketDetail(ticket: TicketDocument) {
  return {
    ...ticketSummary(ticket),
    media: ticket.media,
    annotations: ticket.annotations,
  };
}

export function listOutput(deployment: Deployment, tickets: TicketDocument[]) {
  return { ok: true as const, deployment, count: tickets.length, tickets: tickets.map(ticketSummary) };
}

/** The reply for every command that returns one Ticket: get, update, status, archive, restore. */
export function ticketOutput(deployment: Deployment, ticket: TicketDocument) {
  return { ok: true as const, deployment, ticket: ticketDetail(ticket) };
}

export function attachmentOutput(deployment: Deployment, ticket: TicketDocument, requestId: string) {
  return { ...ticketOutput(deployment, ticket), requestId };
}

export function createOutput(
  deployment: Deployment,
  result: { ticket: TicketDocument; created: boolean; requestId: string },
) {
  return {
    ok: true as const,
    id: result.ticket._id,
    ticket: formatTicketNumber(result.ticket.ticketNumber, result.ticket.projectKey),
    ticketNumber: result.ticket.ticketNumber,
    project: result.ticket.projectKey,
    status: toPublicTicketStatus(result.ticket.status),
    version: result.ticket.version,
    created: result.created,
    deployment,
    requestId: result.requestId,
  };
}

/** The Ticket a create would write. Only a customer's name is looked up in the deployment. */
export function dryRunOutput(
  deployment: Deployment,
  request: TicketContent & { projectKey?: string; customer?: string; toldVia?: string },
  requestId: string,
  files: Array<Pick<File, "name" | "size" | "type">> = [],
) {
  return {
    ok: true as const,
    dryRun: true as const,
    created: false as const,
    deployment,
    ticket: {
      project: request.projectKey ?? null,
      title: request.title,
      description: request.description,
      ...(request.customer === undefined ? {} : { customer: request.customer }),
      ...(request.toldVia === undefined ? {} : { toldVia: request.toldVia }),
      status: "new" as const,
      media: files.map(({ name, size, type }) => ({ name, size, type })),
      origin: "staff" as const,
      createdVia: "codex" as const,
      requestId,
    },
  };
}

export function loginOutput(deployment: Deployment, session: { url: string; expiresAt: number }) {
  return {
    ok: true as const,
    authenticated: true as const,
    role: "staff" as const,
    deployment,
    url: session.url,
    expiresAt: session.expiresAt,
  };
}

export function whoamiOutput(deployment: Deployment, url: string, session: CurrentSession & { expiresAt: number }) {
  return {
    ok: true as const,
    authenticated: true as const,
    role: session.role,
    name: session.name,
    email: session.email,
    deployment,
    url,
    expiresAt: session.expiresAt,
  };
}

export function logoutOutput(deployment: Deployment, loggedOut: boolean) {
  return { ok: true as const, loggedOut, deployment };
}

export function errorOutput(error: TicketCliError, deployment?: Deployment, requestId?: string, details?: { cleanup: { outcome: "unknown" } }) {
  return {
    ok: false as const,
    code: error.code,
    message: error.message,
    ...(deployment ? { deployment } : {}),
    ...(requestId ? { requestId } : {}),
    ...(error.hint ? { hint: error.hint } : {}),
    ...(details ? { details } : {}),
  };
}

export function askOutput(deployment: Deployment, ticket: string, ask: { id: string; state: TicketAsk["state"] }, requestId: string) {
  return { ok: true as const, deployment, ask: ask.id, state: ask.state, ticket, requestId };
}

export function answersOutput(deployment: Deployment, ticket: string, asks: TicketAsk[]) {
  return { ok: true as const, deployment, ticket, count: asks.length, asks: asks.map(ask => ({
    ask: ask.id, kind: ask.kind, state: ask.state, title: ask.title, neededBy: ask.neededBy ?? null,
    sentAt: ask.sentAt ?? null, answeredAt: ask.answeredAt ?? null, changedAt: ask.changedAt ?? null, locked: ask.locked,
    // Staff read the reply to a step's question first; what they use is the answer of the step.
    ...(ask.pageId ? { pageId: ask.pageId } : {}),
    ...(ask.fromStep ? { fromStep: true as const } : {}),
    questions: answersData(ask.questions ?? [], ask.fromStep ? [] : ask.answers),
  })) };
}

/** Only a page with an address for everybody has a `url`. A template page also says who may open it, and where staff see it. */
function pageFacts({ pageId, url, entry, fileCount, totalBytes, template, title, audience, appUrl, customerUrl }: TicketPage) {
  return { ...(url ? { url } : {}), pageId, entry, fileCount, totalBytes, ...(template ? { template, title, audience: audience ?? "link", appUrl, ...(customerUrl ? { customerUrl } : {}) } : {}) };
}

/** What goes to the LINE chat, in words, so whoever shares the page knows before. */
function lineChatWords(group: TicketPagePublishResult["group"]) {
  if (!group) return undefined;
  const gets = group.kind === "page" ? `the title, ${group.pictures === 1 ? "1 picture" : group.pictures ? `${group.pictures} pictures` : "no picture"} and Open`
    : group.kind === "questions" ? "the questions and an Answer button, without pictures"
      : `only "We have a price for you" and Open: no amount, picture or word of the page`;
  const accepted = group.kind === "price" && !group.accepts ? ` It never reads "Price accepted": for that, give the page a decision "start" with an option "yes".` : "";
  return `Once shared, the LINE chat "${group.chat}" gets ${gets}.${accepted}`;
}

export function pagePublishOutput(deployment: Deployment, ticket: string, page: TicketPagePublishResult, { warnings = [], questions = 0, replaced, changed }: { warnings?: string[]; questions?: number; replaced?: boolean; changed?: string[] } = {}) {
  const lineChat = lineChatWords(page.group);
  return { ok: true as const, deployment, ticket, ...pageFacts(page), ...(lineChat ? { lineChat } : {}), created: page.created, requestId: page.requestId, ...(replaced ? { replaced } : {}), ...(changed ? { changed } : {}), ...(questions ? { questions } : {}), ...(warnings.length ? { warnings } : {}) };
}

export function pageListOutput(deployment: Deployment, ticket: string, pages: TicketPage[]) {
  return { ok: true as const, deployment, ticket, count: pages.length, pages: pages.map(page => ({ ...pageFacts(page), publishedAt: page.publishedAt })) };
}

/** `told`: the customer got the message now, and with `ask` also the questions of the plan. A repeated call changes nothing and sends nothing. */
export function pageShareOutput(deployment: Deployment, ticket: string, page: TicketPage, result: { changed: boolean; told: boolean; ask?: string; requestId: string }) {
  return { ok: true as const, deployment, ticket, ...pageFacts(page), ...result };
}

export function pageRevokeOutput(deployment: Deployment, ticket: string, pageId: string, revoked: boolean) {
  return { ok: true as const, deployment, ticket, pageId, revoked };
}
