/**
 * The Ticket SDK for agents and scripts.
 *
 *   import { connectTickets } from "./scripts/ticket/sdk";
 *   const tt = await connectTickets();            // development
 *   const { tickets } = await tt.find({ text: "printer", status: ["open"] });
 *   await tt.update(tickets.map(t => t.ref), { status: "in_progress", assignee: "me" });
 *
 * Every method is one round trip, on one connection, with the staff session the
 * CLI already saved. The CLI commands, `ticket run` scripts and tool
 * definitions are thin layers over this client.
 */
import { randomUUID } from "node:crypto";
import { ConvexHttpClient } from "convex/browser";
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "../../convex/_generated/api";
import { formatTicketNumber } from "../../shared/ticket-numbers";
import { validateTicketText } from "../../shared/ticket-state";
import { normalizeRequestId } from "../../convex/ticket_requests";
import type { TicketRef } from "./cli";
import type { Deployment } from "./deployment";
import { inputError, TicketCliError, validated } from "./errors";
import { defaultDeps } from "./environment";
import { classifyRemoteError, executeTicketCommand, type LiveTicketCommand, type RunTrace, type TicketCliDeps } from "./run";
import type { attachmentOutput, createOutput, dryRunOutput, pageListOutput, pagePublishOutput, pageRevokeOutput } from "./output";
import { TicketSessions } from "./session";
import { isTicketStatus, toPublicTicketStatus, toStoredTicketStatus, type TicketStatus } from "./status";

type Stored = { status: Parameters<typeof toPublicTicketStatus>[0] };
type Public<T extends Stored> = Omit<T, "status"> & { status: TicketStatus };
type FindResult = FunctionReturnType<typeof api.agent.find>;
type ReadResult = Extract<FunctionReturnType<typeof api.agent.read>[number], { missing: false }>;
type ChangeResult = FunctionReturnType<typeof api.agent.change>[number];

export type { TicketStatus } from "./status";
export type TicketRow = Public<FindResult["tickets"][number]>;
export type FoundTickets = Omit<FindResult, "tickets"> & { tickets: TicketRow[] };
export type Ticket = Omit<Public<ReadResult>, "missing" | "history"> & {
  history: Array<Omit<ReadResult["history"][number], "from" | "to"> & { from?: TicketStatus; to?: TicketStatus }>;
};
export type ChangedTicket = Omit<Public<ChangeResult>, "previousStatus"> & { previousStatus: TicketStatus };
export type Overview = Omit<FunctionReturnType<typeof api.agent.overview>, "mine" | "projects"> & {
  projects: Array<{ key: string; name: string; totals: Record<TicketStatus, number> }>;
  mine: TicketRow[];
};

/** `open` stands for every status except resolved. */
export type StatusFilter = TicketStatus | "open";
export type FindInput = {
  text?: string; status?: StatusFilter[]; project?: string[];
  /** `me`, `none` or a staff member's name. */
  assignee?: string;
  archived?: boolean; limit?: number; after?: string;
};
export type ReadOptions = { messages?: number; history?: number };
export type CreateInput = { title: string; description?: string; project?: string; image?: string[]; requestId?: string };
export type ReplyInput = { body: string; ask?: boolean; link?: string; requestId?: string };
export type UpdateInput = {
  status?: TicketStatus; assignee?: string; urgency?: number | null; tag?: string[]; untag?: string[]; archived?: boolean;
  /** Replacing text needs `expectedVersion` from a read. */
  title?: string; description?: string; expectedVersion?: number;
};

const OPEN: TicketStatus[] = ["new", "acknowledged", "in_progress", "waiting_for_customer"];

/** Accepts `pos-12` as well as `POS-0012`. */
export function ticketRef(value: string): TicketRef {
  const match = /^\s*([a-z][a-z0-9]{1,9})-(\d{1,9})\s*$/i.exec(value);
  if (!match || Number(match[2]) < 1) throw inputError("INVALID_TICKET", `"${value}" is not a Ticket reference. Expected KEY-####, for example POS-0007.`);
  return { projectKey: match[1].toUpperCase(), ticketNumber: Number(match[2]) };
}
const canonical = (value: string) => { const ref = ticketRef(value); return formatTicketNumber(ref.ticketNumber, ref.projectKey); };

export function ticketStatus(value: string): TicketStatus {
  if (!isTicketStatus(value)) throw inputError("INVALID_STATUS", `"${value}" is not a Ticket status. Use ${OPEN.join(", ")} or resolved.`);
  return value;
}
const publicRow = <T extends Stored>(row: T): Public<T> => ({ ...row, status: toPublicTicketStatus(row.status) });

/** Drops undefined values, which Convex arguments do not accept in every position. */
function defined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
}

/** An access token the deployment refused before running anything: safe to replace and send again. */
function accessRejected(error: unknown) {
  const text = error instanceof Error ? error.message : "";
  return /AUTH_REQUIRED|InvalidAuthHeader|Unauthenticated|Could not verify OIDC/.test(text);
}

/** A failure that also says which request id makes a retry safe. */
export class TicketError extends TicketCliError {
  constructor(source: TicketCliError, readonly requestId?: string, readonly cleanupUnknown = false) {
    super(source.code, source.message, source.exitCode, source.hint);
    this.name = "TicketError";
  }
}

export class TicketClient {
  private http?: ConvexHttpClient;
  private bearer?: string;

  constructor(readonly deployment: Deployment, private readonly deps: TicketCliDeps, private readonly sessions = new TicketSessions(deps)) {}

  /** Who is signed in, Project totals, and the open Tickets assigned to them. */
  async overview(): Promise<Overview> {
    const result = await this.call(http => http.query(api.agent.overview, {}));
    return {
      ...result,
      projects: result.projects.map(({ totals, ...project }) => ({ ...project, totals: {
        // A status no Ticket has reached yet has no stored total.
        new: totals.new ?? 0, acknowledged: totals.acknowledged ?? 0, in_progress: totals.in_progress ?? 0, waiting_for_customer: totals.waiting ?? 0, resolved: totals.done ?? 0,
      } })),
      mine: result.mine.map(publicRow),
    };
  }

  /** Newest first across Projects, or ranked by relevance when `text` is given. */
  async find(input: FindInput = {}): Promise<FoundTickets> {
    const statuses = input.status?.flatMap(status => status === "open" ? OPEN : [ticketStatus(status)]).map(toStoredTicketStatus);
    const result = await this.call(http => http.query(api.agent.find, defined({
      text: input.text, projectKeys: input.project, statuses: statuses && [...new Set(statuses)],
      assignee: input.assignee, archived: input.archived, limit: input.limit, after: input.after,
    })));
    return { ...result, tickets: result.tickets.map(publicRow) };
  }

  /** Every match, page by page. Search is ranked and has one page, so filter words in the loop. */
  async *each(input: Omit<FindInput, "text" | "after" | "limit"> = {}): AsyncGenerator<TicketRow> {
    // Scripts in `ticket run` are not type-checked; a partial answer would look complete.
    if ("text" in input) throw inputError("INVALID_SEARCH", "each() visits every Ticket and takes no text. Filter in the loop, for example if (/printer/i.test(ticket.title)).");
    let after: string | undefined;
    do {
      const page = await this.find({ ...input, limit: 50, after });
      yield* page.tickets;
      after = page.after;
    } while (after);
  }

  async get(ref: string, options?: ReadOptions): Promise<Ticket>;
  async get(refs: string[], options?: ReadOptions): Promise<Ticket[]>;
  async get(refs: string | string[], options: ReadOptions = {}): Promise<Ticket | Ticket[]> {
    const wanted = (Array.isArray(refs) ? refs : [refs]).map(canonical);
    const rows = await this.call(http => http.query(api.agent.read, defined({ refs: wanted, ...options })));
    const absent = rows.flatMap(row => row.missing ? [row.ref] : []);
    if (absent.length) throw inputError("TICKET_NOT_FOUND", `${absent.join(", ")} not found.`);
    const tickets = rows.flatMap(row => row.missing ? [] : [row]).map(({ missing: _missing, history, ...row }) => ({
      ...publicRow(row),
      history: history.map(({ from, to, ...event }) => ({ ...event, ...(from && to ? { from: toPublicTicketStatus(from), to: toPublicTicketStatus(to) } : {}) })),
    }));
    return Array.isArray(refs) ? tickets : tickets[0];
  }

  /** Idempotent per `requestId`; a failure carries the id to retry with. */
  async create(input: CreateInput) {
    return await this.command<ReturnType<typeof createOutput>>(this.creation(input, false));
  }

  /** Validates and returns the Ticket `create` would write, without writing. */
  async preview(input: CreateInput) {
    return await this.command<ReturnType<typeof dryRunOutput>>(this.creation(input, true));
  }

  /** Changes one Ticket, or the same fields on up to 25: all of them change or none do. */
  async update(ref: string, changes: UpdateInput): Promise<ChangedTicket>;
  async update(refs: string[], changes: UpdateInput): Promise<ChangedTicket[]>;
  async update(refs: string | string[], changes: UpdateInput): Promise<ChangedTicket | ChangedTicket[]> {
    const rows = await this.change(Array.isArray(refs) ? refs : [refs], changes);
    return Array.isArray(refs) ? rows : rows[0];
  }

  /** Writes to the customer. `ask` waits for their answer; `changes` apply in the same transaction. */
  async reply(ref: string, input: string | ReplyInput, changes: Pick<UpdateInput, "status"> = {}): Promise<ChangedTicket & { requestId: string }> {
    const { body, ask, link, requestId = this.deps.newRequestId() } = typeof input === "string" ? { body: input } as ReplyInput : input;
    const reply = defined({ body, ask, link, requestId: validated(() => normalizeRequestId(requestId)) });
    try {
      const [row] = await this.change([ref], changes, reply);
      return { ...row, requestId };
    } catch (error) {
      throw error instanceof TicketCliError ? new TicketError(error, requestId) : error;
    }
  }

  async attach(ref: string, input: { image: string[]; expectedVersion: number; requestId?: string }) {
    return await this.command<ReturnType<typeof attachmentOutput>>(defined({ kind: "attach" as const, deployment: this.deployment, ref: ticketRef(ref),
      images: input.image, expectedVersion: input.expectedVersion, requestId: input.requestId }));
  }

  async publishPage(ref: string, source: string, options: { entry?: string; requestId?: string } = {}) {
    return await this.command<ReturnType<typeof pagePublishOutput>>(defined({ kind: "pagePublish" as const, deployment: this.deployment, ref: ticketRef(ref), source, ...options }));
  }

  async pages(ref: string) {
    return await this.command<ReturnType<typeof pageListOutput>>({ kind: "pageList", deployment: this.deployment, ref: ticketRef(ref) });
  }

  async revokePage(ref: string, pageId: string) {
    return await this.command<ReturnType<typeof pageRevokeOutput>>({ kind: "pageRevoke", deployment: this.deployment, ref: ticketRef(ref), pageId });
  }

  private creation(input: CreateInput, dryRun: boolean): LiveTicketCommand {
    return { kind: "create", deployment: this.deployment, images: input.image ?? [], dryRun, request: validated(() => defined({
      ...validateTicketText(input.title, input.description ?? ""),
      requestId: input.requestId === undefined ? undefined : normalizeRequestId(input.requestId),
      projectKey: input.project?.trim().toUpperCase(),
    })) };
  }

  private async change(refs: string[], changes: UpdateInput, reply?: FunctionArgs<typeof api.agent.change>["reply"]): Promise<ChangedTicket[]> {
    const { status, tag, untag, ...rest } = changes;
    const rows = await this.call(http => http.mutation(api.agent.change, defined({
      refs: [...new Set(refs.map(canonical))], ...rest, addTags: tag, removeTags: untag, reply,
      status: status === undefined ? undefined : toStoredTicketStatus(ticketStatus(status)),
    })));
    return rows.map(row => ({ ...publicRow(row), previousStatus: toPublicTicketStatus(row.previousStatus) }));
  }

  /** The existing create, image and page commands, on this client's session. */
  async command<T>(command: LiveTicketCommand): Promise<T> {
    const trace: RunTrace = {};
    try {
      return await executeTicketCommand(command, this.deps, trace, this.sessions) as T;
    } catch (error) {
      throw new TicketError(classifyRemoteError(error, this.deployment), trace.requestId, trace.cleanupUnknown);
    }
  }

  private async call<T>(send: (http: ConvexHttpClient) => Promise<T>): Promise<T> {
    try {
      try {
        return await send(await this.connection());
      } catch (error) {
        if (!accessRejected(error)) throw error;
        return await send(await this.connection(this.bearer));
      }
    } catch (error) {
      throw classifyRemoteError(error, this.deployment);
    }
  }

  private async connection(rejected?: string) {
    const { url, token } = await this.sessions.access(this.deployment, rejected);
    this.http ??= new ConvexHttpClient(url, { logger: false, skipConvexDeploymentUrlCheck: true });
    if (token !== this.bearer) this.http.setAuth(this.bearer = token);
    return this.http;
  }
}

/** Development by default. Production is used only when asked for by name. */
export async function connectTickets(options: { target?: Deployment } = {}): Promise<TicketClient> {
  const target = options.target ?? "dev";
  return new TicketClient(target, defaultDeps(target));
}

export const newRequestId = randomUUID;
