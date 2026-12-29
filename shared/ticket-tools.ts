/**
 * What agents can do with Tickets, declared once. The CLI flags, its help, the
 * JSON-Schema tool definitions and the remote MCP tools are all derived from
 * this list, so they cannot drift apart.
 */
import type { AgentTickets, Closing, CreateInput, FindInput, UpdateInput } from "./ticket-agent";
import { TOLD_VIA } from "./customers";
import { cleanPrice, PRICE_LIMITS, TICKET_KINDS, type Price } from "./request";
import { CLOSING_RULE, cleanClosing } from "./ticket-closing";
import { inputError } from "./ticket-errors";
import { MAX_URGENCY_SCORE, MIN_URGENCY_SCORE } from "./ticket-state";
import { changedText, commandText, foundText, overviewText, table, ticketsText, todayText } from "./ticket-text";

type Field = {
  type: "string" | "strings" | "integer" | "boolean";
  description: string;
  values?: readonly string[];
  required?: true;
  /** Given without a flag on the command line; the last one takes every remaining word. */
  positional?: true;
  /** Reads a file on the caller's machine, so remote tools leave it out. */
  local?: true;
};
type Input = Record<string, string | string[] | number | boolean | undefined>;
export type Operation = {
  name: string;
  summary: string;
  fields: Record<string, Field>;
  /** Changes stored data. */
  writes: boolean;
  run(tickets: AgentTickets, input: Input): Promise<string>;
};

/** Up to this many search matches are printed in full. */
const FEW = 2;
const LOOKUP_CHARS = 2_000;

const STATUSES = ["new", "acknowledged", "in_progress", "waiting_for_customer", "resolved"] as const;
const TICKET: Field = { type: "string", required: true, positional: true, description: "Reference, like POS-0007." };
const TICKETS: Field = { type: "strings", required: true, positional: true, description: "References, like POS-0007 APP-0012." };
const REQUEST_ID: Field = { type: "string", description: "To retry a failed call: the id from its error." };

/** Checked before sending: JSON turns a number that did not parse into null, which would clear the score. */
function urgencyScore(value: string) {
  if (value === "none") return null;
  const score = Number(value);
  if (Number.isInteger(score) && score >= MIN_URGENCY_SCORE && score <= MAX_URGENCY_SCORE) return score;
  throw inputError("INVALID_URGENCY", `urgency is a whole number from ${MIN_URGENCY_SCORE} to ${MAX_URGENCY_SCORE}, or none.`);
}

/** `12000 5 A list of sales by day`: baht, working days, and what the customer gets. */
function priceLine(value: string): Price {
  const [, baht, days, gets] = /^\s*(\d+)\s+(\d+)\s+(\S.*)$/.exec(value) ?? [];
  try { if (gets) return cleanPrice({ baht: Number(baht), days: Number(days), gets }); } catch { /* Said below. */ }
  throw inputError("INVALID_PRICE", `Write "<baht> <working days> <what they get>": whole baht (0 is free), ${PRICE_LIMITS.days} days at most, one line.`);
}

/** The three lines the customer reads about a fix. \`get\` says which language their LINE group reads. */
const CLOSING_FIELDS = {
  problem: { type: "string", description: "With status resolved, one Ticket: what was wrong, in one short line the customer reads." },
  changed: { type: "string", description: "With problem: what was changed." },
  todo: { type: "string", description: "What the customer must do now." },
} as const;

function closingLines({ problem, changed, todo }: Input, status: Input[string]): Closing | undefined {
  if (problem === undefined && changed === undefined && todo === undefined) return undefined;
  if (status !== "resolved" || problem === undefined || changed === undefined) throw inputError("INVALID_INPUT", "--problem and --changed go together with --status resolved.");
  try { return cleanClosing({ problem, changed, ...(todo === undefined ? {} : { todo }) } as Closing); }
  catch { throw inputError("CLOSING_INVALID", CLOSING_RULE); }
}

function operation<const F extends Record<string, Field>>(definition: Omit<Operation, "fields" | "run"> & { fields: F; run(tickets: AgentTickets, input: Input): Promise<string> }): Operation {
  return definition;
}

export const OPERATIONS: readonly Operation[] = [
  operation({
    name: "home", writes: false, summary: "Who is signed in, Project totals, and open Tickets assigned to you.", fields: {},
    run: async tickets => overviewText(await tickets.overview(), tickets.deployment),
  }),
  operation({
    name: "today", writes: false, summary: "What needs you today, in groups, as in the app.",
    fields: {
      project: { type: "string", description: "Project key." },
      team: { type: "boolean", description: "Everybody's, and open per person." },
    },
    run: async (tickets, input) => todayText(await tickets.today({ project: input.project as string | undefined, team: input.team === true })),
  }),
  operation({
    name: "find", writes: false, summary: "Filter or search Tickets, newest first. Filters combine; repeatable ones match any value. A search with one or two matches prints them in full.",
    fields: {
      text: { type: "string", positional: true, description: "Search words." },
      status: { type: "strings", values: ["open", ...STATUSES], description: "open means every status except resolved." },
      project: { type: "strings", description: "Like POS." },
      assignee: { type: "string", description: "me, none, or a staff name." },
      customer: { type: "string", description: "Whole name or id of a customer, or of one of its people." },
      archived: { type: "boolean", description: "Archived ones instead." },
      limit: { type: "integer", description: "Rows, 1-50; 20 by default." },
      after: { type: "string", description: "The value a previous page printed as `more`." },
    },
    run: async (tickets, input) => {
      const found = await tickets.find(input as FindInput);
      const refs = found.tickets.map(ticket => ticket.ref);
      // A narrow search is a lookup: answer it now instead of costing the agent another turn.
      if (!input.text || !refs.length || refs.length > FEW) return foundText(found);
      return `${foundText(found)}\n\n${ticketsText(await tickets.get(refs), LOOKUP_CHARS)}`;
    },
  }),
  operation({
    name: "get", writes: false, summary: "Full text, files, notes, pages and latest messages of up to 10 Tickets in one call.",
    fields: {
      tickets: TICKETS,
      messages: { type: "integer", description: "Per Ticket, 0-30; default 5." },
      history: { type: "integer", description: "Audit events, 0-30; default none." },
    },
    run: async (tickets, { tickets: refs, messages, history }) => ticketsText(await tickets.get(refs as string[], { messages, history } as { messages?: number; history?: number })),
  }),
  operation({
    name: "create", writes: true, summary: "Create a Ticket. Only when the user asked for one.",
    fields: {
      title: { type: "string", required: true, description: "1-100 characters." },
      description: { type: "string", description: "Up to 10000 characters." },
      project: { type: "string", description: "Project key; needed when several Projects exist." },
      customer: { type: "string", description: "Who it is for, named as in find. They can read it." },
      via: { type: "string", values: TOLD_VIA, description: "How the customer told us." },
      image: { type: "strings", local: true, description: "Local path or HTTPS URL; up to 10." },
      "dry-run": { type: "boolean", description: "Validate only." },
      "request-id": REQUEST_ID,
    },
    run: async (tickets, { "dry-run": dryRun, "request-id": requestId, ...input }) => dryRun
      ? commandText.preview(await tickets.preview({ ...input, requestId } as CreateInput))
      : commandText.created(await tickets.create({ ...input, requestId } as CreateInput)),
  }),
  operation({
    name: "update", writes: true, summary: "Change fields on up to 25 Tickets: all change or none do. No read is needed first, except for text.",
    fields: {
      tickets: TICKETS,
      status: { type: "string", values: STATUSES, description: "New status." },
      kind: { type: "string", values: TICKET_KINDS, description: "request: something new." },
      price: { type: "string", description: "Request: '<baht> <days> <what they get>'. People approve it." },
      assignee: { type: "string", description: "me, none, or a staff name." },
      customer: { type: "string", description: "Who it is for, named as in find, or none. They can read it; the customer before cannot." },
      urgency: { type: "string", description: "Score 1-100, or none to clear." },
      ready: { type: "string", description: "Day it will be ready, like 2027-01-14, or none. The customer sees it." },
      why: { type: "string", description: "With ready, when a day moves: why. The customer reads it." },
      tag: { type: "strings", description: "Tag to add." },
      untag: { type: "strings", description: "Tag to remove." },
      archive: { type: "boolean", description: "Archive; restorable for 30 days." },
      restore: { type: "boolean", description: "Restore from the archive." },
      title: { type: "string", description: "New title; needs expected-version." },
      description: { type: "string", description: "New description; needs expected-version." },
      "expected-version": { type: "integer", description: "Refuse if it is no longer at this version." },
      ...CLOSING_FIELDS,
      "fixed-in": { type: "string", description: "With status resolved: the version that fixed it." },
    },
    run: async (tickets, { tickets: refs, archive, restore, urgency, ready, customer, "expected-version": expectedVersion, problem, changed, todo, price, "fixed-in": fixedIn, ...input }) => {
      if (fixedIn !== undefined && input.status !== "resolved") throw inputError("INVALID_INPUT", "--fixed-in goes with --status resolved.");
      if (archive && restore) throw inputError("INVALID_INPUT", "Use archive or restore, not both.");
      const closing = closingLines({ problem, changed, todo }, input.status);
      if (closing && (refs as string[]).length > 1) throw inputError("INVALID_INPUT", "Problem, changed and todo belong to one Ticket. Resolve Tickets that need them one at a time.");
      const asked = price === undefined ? undefined : priceLine(price as string);
      const score = urgency === undefined ? undefined : urgencyScore(urgency as string);
      return changedText(await tickets.update(refs as string[], { ...input, price: asked, customer: customer === "none" ? null : customer, closing, fixedIn, urgency: score, ready: ready === "none" ? null : ready, expectedVersion, archived: archive ? true : restore ? false : undefined } as UpdateInput));
    },
  }),
  operation({
    name: "version", writes: true, summary: "Add a version.",
    fields: {
      project: { type: "string", required: true, positional: true, description: "Project key." },
      name: { type: "string", required: true, positional: true, description: "Like 26.12.03." },
      day: { type: "string", description: "Like 2026-12-30; today by default." },
      note: { type: "string", description: "One short line." },
      change: { type: "boolean", description: "Change one." },
    },
    run: async (tickets, { project, name, day, note, change }) => {
      const saved = await tickets.version(project as string, name as string, { day: day as string | undefined, note: note as string | undefined, change: change as boolean | undefined });
      return `${saved.created ? "added" : "changed"} version ${saved.name} of ${saved.project}, ${saved.day}${saved.note ? `: ${saved.note}` : ""}`;
    },
  }),
  operation({
    name: "note", writes: true, summary: "Team note: staff only, never sent. @Name alerts them.",
    fields: {
      ticket: TICKET,
      body: { type: "string", required: true, positional: true, description: "Note text." },
      "request-id": REQUEST_ID,
    },
    run: async (tickets, { ticket, body, "request-id": requestId }) => {
      const { ref, created } = await tickets.note(ticket as string, body as string, requestId as string | undefined);
      return created ? `team note saved on ${ref}` : `already saved on ${ref}; nothing was changed`;
    },
  }),
  operation({
    name: "same", writes: true, summary: "Put Tickets with one problem together. Staff only.",
    fields: { tickets: TICKETS },
    run: async (tickets, { tickets: refs }) => {
      const { title, tickets: count, customers, added } = await tickets.same(refs as string[]);
      return `${added ? "together" : "already together"}: ${count} Tickets, ${customers ? `${customers} customers, ` : ""}"${title}"`;
    },
  }),
  operation({
    name: "reply", writes: true, summary: "Send a message to the customer on a Ticket. Only when the user asked for it.",
    fields: {
      ticket: TICKET,
      body: { type: "string", required: true, positional: true, description: "Text the customer reads." },
      ask: { type: "boolean", description: "Wait for their answer: sets waiting_for_customer." },
      status: { type: "string", values: STATUSES, description: "Also set this status." },
      link: { type: "string", description: "HTTPS link to include." },
      ...CLOSING_FIELDS,
      "request-id": REQUEST_ID,
    },
    run: async (tickets, { ticket, body, ask, link, status, problem, changed, todo, "request-id": requestId }) => {
      const closing = closingLines({ problem, changed, todo }, status);
      const row = await tickets.reply(ticket as string, { body, ask, link, requestId } as { body: string }, { status, closing } as Pick<UpdateInput, "status" | "closing">);
      return row.changed ? changedText([row]).replace(/^1 changed/, "sent") : `already sent; nothing was changed\n${table([row])}`;
    },
  }),
];

export const operationNamed = (name: string) => OPERATIONS.find(item => item.name === name);

const JSON_TYPE = { string: { type: "string" }, strings: { type: "array", items: { type: "string" } }, integer: { type: "integer" }, boolean: { type: "boolean" } } as const;

/** Which tools to offer: everything here, or what a remote caller with this permission can use. */
type ToolAccess = { remote?: boolean; readOnly?: boolean };
const offered = (item: Operation, { readOnly }: ToolAccess) => !(readOnly && item.writes);
const offeredFields = (item: Operation, { remote }: ToolAccess) => Object.entries(item.fields).filter(([, field]) => !(remote && field.local));

const toolName = (item: Operation) => `ticket_${item.name}`;
function inputSchema(item: Operation, access: ToolAccess) {
  const fields = offeredFields(item, access);
  return {
    type: "object" as const,
    properties: Object.fromEntries(fields.map(([key, field]) => {
      const type = JSON_TYPE[field.type];
      const property = field.values ? ("items" in type ? { ...type, items: { type: "string", enum: field.values } } : { ...type, enum: field.values }) : type;
      return [key.replace(/-/g, "_"), { ...property, description: field.description }];
    })),
    required: fields.filter(([, field]) => field.required).map(([key]) => key),
    additionalProperties: false,
  };
}

/** Tool definitions for any agent framework that takes JSON Schema (Messages API, Agent SDK, MCP). */
export function ticketTools(access: ToolAccess = {}) {
  return OPERATIONS.filter(item => offered(item, access)).map(item => ({ name: toolName(item), description: item.summary, input_schema: inputSchema(item, access) }));
}

/** The same tools as MCP describes them. The hints let an app ask its user before a change. */
export function mcpTools(access: ToolAccess) {
  return OPERATIONS.filter(item => offered(item, access)).map(item => ({
    name: toolName(item), description: item.summary, inputSchema: inputSchema(item, access),
    annotations: {
      readOnlyHint: !item.writes,
      // Creating only adds; changes can replace text, and a reply reaches a customer.
      ...(item.writes ? { destructiveHint: item.name !== "create", openWorldHint: item.name === "reply" } : {}),
    },
  }));
}

const TYPE_NAME = { string: "text", strings: "a list of text", integer: "a whole number", boolean: "true or false" } as const;
function accepted(field: Field, value: unknown) {
  switch (field.type) {
    case "string": return typeof value === "string";
    case "strings": return Array.isArray(value) && value.every(item => typeof item === "string");
    case "integer": return Number.isInteger(value);
    case "boolean": return typeof value === "boolean";
  }
}

/** Runs one tool call and returns its text. Failures throw a `TicketCliError`. */
export async function runTicketTool(tickets: AgentTickets, name: string, input: Record<string, unknown>, access: ToolAccess = {}): Promise<string> {
  const found = OPERATIONS.find(item => toolName(item) === name);
  if (!found || !offered(found, access)) throw inputError("UNKNOWN_TOOL", `No tool named ${name}.`);
  const fields = new Map(offeredFields(found, access));
  const known: Input = {};
  for (const [key, value] of Object.entries(input)) {
    const field = fields.get(key.replace(/_/g, "-"));
    if (!field) throw inputError("INVALID_INPUT", `${name} has no field ${key}.`);
    // Models often send null for a field they leave out, and one value for a list.
    if (value === null) continue;
    const given = field.type === "strings" && typeof value === "string" ? [value] : value;
    if (!accepted(field, given)) throw inputError("INVALID_INPUT", `${key} must be ${TYPE_NAME[field.type]}.`);
    const wrong = field.values && [given].flat().find(item => !field.values!.includes(String(item)));
    if (wrong !== undefined) throw inputError("INVALID_INPUT", `${key} is one of: ${field.values!.join(", ")}.`);
    known[key.replace(/_/g, "-")] = given as Input[string];
  }
  const absent = Array.from(fields).find(([key, field]) => field.required && known[key] === undefined);
  if (absent) throw inputError("INVALID_INPUT", `${name} needs ${absent[0]}.`);
  return await found.run(tickets, known);
}
