/**
 * What an agent can do with Tickets, independent of how the calls travel. The
 * SDK sends them with a staff session or a Ticket key; the remote MCP endpoint
 * runs them inside the deployment. Everything they say and return is decided here.
 */
import type { FunctionArgs, FunctionReturnType } from "convex/server";
import type { api } from "../convex/_generated/api";
import { bangkokDay } from "./planned-day";
import type { TOLD_VIA } from "./customers";
import type { Closing } from "./ticket-closing";
import type { Price, TicketKind } from "./request";
import { inputError, TicketCliError, TicketError } from "./ticket-errors";
import { formatTicketNumber } from "./ticket-numbers";
import { isTicketStatus, toPublicTicketStatus, toStoredTicketStatus, type TicketStatus } from "./ticket-status-words";

type AgentApi = typeof api.agent;
export type AgentCall = keyof AgentApi;
export type AgentArgs<K extends AgentCall> = FunctionArgs<AgentApi[K]>;
export type AgentResult<K extends AgentCall> = FunctionReturnType<AgentApi[K]>;

type Stored = { status: Parameters<typeof toPublicTicketStatus>[0] };
type Public<T extends Stored> = Omit<T, "status"> & { status: TicketStatus };
type ReadResult = Extract<AgentResult<"read">[number], { missing: false }>;
type ChangeResult = AgentResult<"change">[number];

export type { TicketStatus } from "./ticket-status-words";
export type { Closing } from "./ticket-closing";
export type TicketRow = Public<AgentResult<"find">["tickets"][number]>;
type TodayResult = AgentResult<"today">;
export type TodayProject = Omit<TodayResult, "groups"> & { groups: Array<Omit<TodayResult["groups"][number], "tickets"> & { tickets: TicketRow[] }> };
export type FoundTickets = Omit<AgentResult<"find">, "tickets"> & { tickets: TicketRow[] };
export type Ticket = Omit<Public<ReadResult>, "missing" | "history"> & {
  history: Array<Omit<ReadResult["history"][number], "from" | "to"> & { from?: TicketStatus; to?: TicketStatus }>;
};
export type ChangedTicket = Omit<Public<ChangeResult>, "previousStatus"> & { previousStatus: TicketStatus };
export type Overview = Omit<AgentResult<"overview">, "mine" | "projects"> & {
  projects: Array<{ key: string; name: string; totals: Record<TicketStatus, number> }>;
  mine: TicketRow[];
};
export type CreatedTicket = { ticket: string; created: boolean; status: string; version: number; requestId: string };
export type TicketPreview = { ticket: { project: string | null; title: string; description: string; customer?: string; media: unknown[] } };

/** `open` stands for every status except resolved. */
export type StatusFilter = TicketStatus | "open";
export type FindInput = {
  text?: string; status?: StatusFilter[]; project?: string[];
  /** `me`, `none` or a staff member's name. */
  assignee?: string;
  /** The whole name or the id of a customer, or of one of its people. */
  customer?: string;
  archived?: boolean; limit?: number; after?: string;
};
export type ReadOptions = { messages?: number; history?: number };
export type CreateInput = { title: string; description?: string; project?: string; image?: string[]; requestId?: string;
  /** Who the Ticket is for: the whole name or the id of a customer, or of one of its people. They can read it. */
  customer?: string;
  /** How the customer told us. */
  via?: (typeof TOLD_VIA)[number];
};
export type ReplyInput = { body: string; ask?: boolean; link?: string; requestId?: string };
export type UpdateInput = {
  status?: TicketStatus; assignee?: string;
  kind?: TicketKind;
  /** A Request's price. It waits for an Owner's OK, which no agent gives. */
  price?: Price;
  /** Whom the Ticket is for from now on; null for nobody. The customer it had can not read it any more. */
  customer?: string | null;
  urgency?: number | null; tag?: string[]; untag?: string[]; archived?: boolean;
  /** The day it will be ready, `2027-01-14`; null removes it. `why` says why it moved, and the customer reads it. */
  ready?: string | null; why?: string;
  /** Replacing text needs `expectedVersion` from a read. */
  title?: string; description?: string; expectedVersion?: number;
  /** What the customer reads about the fix. Only with status resolved, on one Ticket. */
  closing?: Closing;
  /** The version that fixed them, by name. Only with status resolved. */
  fixedIn?: string;
};

const OPEN: TicketStatus[] = ["new", "acknowledged", "in_progress", "waiting_for_customer"];

/** Accepts `pos-12` as well as `POS-0012`. */
export function ticketRef(value: string) {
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
export function defined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)) as T;
}

export abstract class AgentTickets {
  /** Where the Tickets live, as shown to the agent. */
  abstract readonly deployment: string;

  /** One round trip. Failures are thrown as `TicketCliError`. */
  protected abstract send<K extends AgentCall>(name: K, args: AgentArgs<K>): Promise<AgentResult<K>>;
  /** Idempotent per `requestId`; a failure carries the id to retry with. */
  abstract create(input: CreateInput): Promise<CreatedTicket>;
  /** Validates and returns the Ticket `create` would write, without writing. */
  abstract preview(input: CreateInput): Promise<TicketPreview>;

  protected newRequestId(): string { return crypto.randomUUID(); }
  protected requestId(given: string | undefined) { return given ?? this.newRequestId(); }

  /** Who is signed in, Project totals, and the open Tickets assigned to them. */
  async overview(): Promise<Overview> {
    const result = await this.send("overview", {});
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
    const result = await this.send("find", defined({
      text: input.text, projectKeys: input.project, statuses: statuses && [...new Set(statuses)],
      assignee: input.assignee, customer: input.customer, archived: input.archived, limit: input.limit, after: input.after,
    }));
    return { ...result, tickets: result.tickets.map(publicRow) };
  }

  /** What needs you today, or with `team` everybody, grouped as the app's Today. One call for each Project. */
  async today(input: { project?: string; team?: boolean } = {}): Promise<TodayProject[]> {
    const keys = input.project ? [input.project] : (await this.send("overview", {})).projects.map(project => project.key);
    const day = bangkokDay(Date.now());
    const projects: TodayProject[] = [];
    for (const projectKey of keys) {
      const found = await this.send("today", defined({ projectKey, team: input.team, day }));
      projects.push({ ...found, groups: found.groups.map(group => ({ ...group, tickets: group.tickets.map(publicRow) })) });
    }
    return projects;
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
    const rows = await this.send("read", defined({ refs: wanted, ...options }));
    const absent = rows.flatMap(row => row.missing ? [row.ref] : []);
    if (absent.length) throw inputError("TICKET_NOT_FOUND", `${absent.join(", ")} not found.`);
    const tickets = rows.flatMap(row => row.missing ? [] : [row]).map(({ missing: _missing, history, ...row }) => ({
      ...publicRow(row),
      history: history.map(({ from, to, ...event }) => ({ ...event, ...(from && to ? { from: toPublicTicketStatus(from), to: toPublicTicketStatus(to) } : {}) })),
    }));
    return Array.isArray(refs) ? tickets : tickets[0];
  }

  /** Changes one Ticket, or the same fields on up to 25: all of them change or none do. */
  async update(ref: string, changes: UpdateInput): Promise<ChangedTicket>;
  async update(refs: string[], changes: UpdateInput): Promise<ChangedTicket[]>;
  async update(refs: string | string[], changes: UpdateInput): Promise<ChangedTicket | ChangedTicket[]> {
    const rows = await this.change(Array.isArray(refs) ? refs : [refs], changes);
    return Array.isArray(refs) ? rows : rows[0];
  }

  /** Adds a version, or with `change` changes one. `day` is `2027-01-14`; left out: today, or the day it has. */
  async version(project: string, name: string, input: { day?: string; note?: string; change?: boolean } = {}) {
    return await this.send("version", defined({ project, name, ...input }));
  }

  /** A note only the team sees. Idempotent per `requestId`; a failure carries the id to retry with. */
  async note(ref: string, body: string, given?: string): Promise<AgentResult<"note"> & { requestId: string }> {
    const requestId = this.requestId(given);
    try {
      return { ...await this.send("note", { ref: canonical(ref), body, requestId }), requestId };
    } catch (error) {
      throw error instanceof TicketCliError ? new TicketError(error, requestId) : error;
    }
  }

  /** Puts Tickets of one Project under one shared problem, which only the team sees. Repeating it changes nothing. */
  async same(refs: string[]): Promise<AgentResult<"same">> {
    return await this.send("same", { refs: refs.map(canonical) });
  }

  /** Writes to the customer. `ask` waits for their answer; `changes` apply in the same transaction. */
  async reply(ref: string, input: string | ReplyInput, changes: Pick<UpdateInput, "status" | "closing" | "fixedIn"> = {}): Promise<ChangedTicket & { requestId: string }> {
    const { body, ask, link, requestId: given } = typeof input === "string" ? { body: input } as ReplyInput : input;
    const requestId = this.requestId(given);
    try {
      const [row] = await this.change([ref], changes, defined({ body, ask, link, requestId }));
      return { ...row, requestId };
    } catch (error) {
      throw error instanceof TicketCliError ? new TicketError(error, requestId) : error;
    }
  }

  private async change(refs: string[], changes: UpdateInput, reply?: AgentArgs<"change">["reply"]): Promise<ChangedTicket[]> {
    const { status, tag, untag, ...rest } = changes;
    const rows = await this.send("change", defined({
      refs: [...new Set(refs.map(canonical))], ...rest, addTags: tag, removeTags: untag, reply,
      status: status === undefined ? undefined : toStoredTicketStatus(ticketStatus(status)),
    }));
    return rows.map(row => ({ ...publicRow(row), previousStatus: toPublicTicketStatus(row.previousStatus) }));
  }
}
