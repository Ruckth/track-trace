/**
 * What agents can do with Tickets, declared once. The CLI flags, its help, and
 * the JSON-Schema tool definitions are all derived from this list, so they
 * cannot drift apart.
 */
import { validateUrgencyScore } from "../../shared/ticket-state";
import { inputError, validated } from "./errors";
import type { CreateInput, FindInput, TicketClient, UpdateInput } from "./sdk";
import { changedText, commandText, foundText, overviewText, ticketsText } from "./text";

type Field = {
  type: "string" | "strings" | "integer" | "boolean";
  description: string;
  values?: readonly string[];
  required?: true;
  /** Given without a flag on the command line; the last one takes every remaining word. */
  positional?: true;
};
type Input = Record<string, string | string[] | number | boolean | undefined>;
export type Operation = {
  name: string;
  summary: string;
  fields: Record<string, Field>;
  /** Changes stored data. */
  writes: boolean;
  run(tickets: TicketClient, input: Input): Promise<string>;
};

/** Up to this many search matches are printed in full. */
const FEW = 2;
const LOOKUP_CHARS = 2_000;

const STATUSES = ["new", "acknowledged", "in_progress", "waiting_for_customer", "resolved"] as const;
const TICKET: Field = { type: "string", required: true, positional: true, description: "Ticket reference, for example POS-0007." };
const TICKETS: Field = { type: "strings", required: true, positional: true, description: "Ticket references, for example POS-0007 APP-0012." };
const REQUEST_ID: Field = { type: "string", description: "Only when retrying a failed call: the id from its error." };

function operation<const F extends Record<string, Field>>(definition: Omit<Operation, "fields" | "run"> & { fields: F; run(tickets: TicketClient, input: Input): Promise<string> }): Operation {
  return definition;
}

export const OPERATIONS: readonly Operation[] = [
  operation({
    name: "home", writes: false, summary: "Who is signed in, Project totals, and open Tickets assigned to you.", fields: {},
    run: async tickets => overviewText(await tickets.overview(), tickets.deployment),
  }),
  operation({
    name: "find", writes: false, summary: "Filter or search Tickets across Projects, newest first. Filters combine; repeatable ones match any value. A search with one or two matches also prints them in full.",
    fields: {
      text: { type: "string", positional: true, description: "Words to search for; best matches first." },
      status: { type: "strings", values: ["open", ...STATUSES], description: "open means every status except resolved." },
      project: { type: "strings", description: "Project key, for example POS." },
      assignee: { type: "string", description: "me, none, or a staff name." },
      archived: { type: "boolean", description: "Archived Tickets instead of active ones." },
      limit: { type: "integer", description: "Rows to return, 1-50; 20 by default." },
      after: { type: "string", description: "The value a previous page printed as `more`." },
    },
    run: async (tickets, input) => {
      const found = await tickets.find(input as FindInput);
      const refs = found.tickets.map(ticket => ticket.ref);
      // A narrow search is a lookup: answer it now instead of costing the agent another turn.
      if (!input.text || !refs.length || refs.length > FEW || found.hasMore) return foundText(found);
      return `${foundText(found)}\n\n${ticketsText(await tickets.get(refs), LOOKUP_CHARS)}`;
    },
  }),
  operation({
    name: "get", writes: false, summary: "Full text, files, notes, pages and latest messages of up to 10 Tickets in one call.",
    fields: {
      tickets: TICKETS,
      messages: { type: "integer", description: "Latest messages per Ticket, 0-30; 5 by default." },
      history: { type: "integer", description: "Latest audit events per Ticket, 0-30; none by default." },
    },
    run: async (tickets, { tickets: refs, messages, history }) => ticketsText(await tickets.get(refs as string[], { messages, history } as { messages?: number; history?: number })),
  }),
  operation({
    name: "create", writes: true, summary: "Create a Ticket. Only when the user asked for one.",
    fields: {
      title: { type: "string", required: true, description: "1-100 characters." },
      description: { type: "string", description: "Up to 10000 characters." },
      project: { type: "string", description: "Project key; needed when several Projects exist." },
      image: { type: "strings", description: "Local path or HTTPS URL; up to 10." },
      "dry-run": { type: "boolean", description: "Validate and show the Ticket without creating it." },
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
      assignee: { type: "string", description: "me, none, or a staff name." },
      urgency: { type: "string", description: "Score 1-100, or none to clear." },
      tag: { type: "strings", description: "Tag to add." },
      untag: { type: "strings", description: "Tag to remove." },
      archive: { type: "boolean", description: "Archive; restorable for 30 days." },
      restore: { type: "boolean", description: "Restore from the archive." },
      title: { type: "string", description: "Replace the title; needs expected-version." },
      description: { type: "string", description: "Replace the description; needs expected-version." },
      "expected-version": { type: "integer", description: "Refuse if the Ticket is no longer at this version." },
    },
    run: async (tickets, { tickets: refs, archive, restore, urgency, "expected-version": expectedVersion, ...input }) => {
      if (archive && restore) throw inputError("INVALID_INPUT", "Use archive or restore, not both.");
      const score = urgency === undefined ? undefined : urgency === "none" ? null : validated(() => validateUrgencyScore(Number(urgency)));
      return changedText(await tickets.update(refs as string[], { ...input, urgency: score, expectedVersion, archived: archive ? true : restore ? false : undefined } as UpdateInput));
    },
  }),
  operation({
    name: "reply", writes: true, summary: "Send a message to the customer on a Ticket. Only when the user asked for it.",
    fields: {
      ticket: TICKET,
      body: { type: "string", required: true, positional: true, description: "Message text the customer reads." },
      ask: { type: "boolean", description: "Wait for their answer: sets waiting_for_customer." },
      status: { type: "string", values: STATUSES, description: "Also set this status, for example resolved." },
      link: { type: "string", description: "HTTPS link to include." },
      "request-id": REQUEST_ID,
    },
    run: async (tickets, { ticket, body, ask, link, status, "request-id": requestId }) =>
      changedText([await tickets.reply(ticket as string, { body, ask, link, requestId } as { body: string }, { status } as Pick<UpdateInput, "status">)]).replace(/^1 changed/, "sent"),
  }),
];

export const operationNamed = (name: string) => OPERATIONS.find(item => item.name === name);

const JSON_TYPE = { string: { type: "string" }, strings: { type: "array", items: { type: "string" } }, integer: { type: "integer" }, boolean: { type: "boolean" } } as const;

/** Tool definitions for any agent framework that takes JSON Schema (Messages API, Agent SDK, MCP). */
export function ticketTools() {
  return OPERATIONS.map(({ name, summary, fields }) => ({
    name: `ticket_${name}`,
    description: summary,
    input_schema: {
      type: "object" as const,
      properties: Object.fromEntries(Object.entries(fields).map(([key, field]) => {
        const type = JSON_TYPE[field.type];
        const property = field.values ? ("items" in type ? { ...type, items: { type: "string", enum: field.values } } : { ...type, enum: field.values }) : type;
        return [key.replace(/-/g, "_"), { ...property, description: field.description }];
      })),
      required: Object.entries(fields).filter(([, field]) => field.required).map(([key]) => key),
      additionalProperties: false,
    },
  }));
}

/** Runs one tool call and returns its text. Failures throw a `TicketCliError`. */
export async function runTicketTool(tickets: TicketClient, name: string, input: Record<string, unknown>): Promise<string> {
  const found = operationNamed(name.replace(/^ticket_/, ""));
  if (!found) throw inputError("UNKNOWN_TOOL", `No tool named ${name}.`);
  const known: Input = {};
  for (const [key, value] of Object.entries(input)) {
    const field = key.replace(/_/g, "-");
    if (!(field in found.fields)) throw inputError("INVALID_INPUT", `${name} has no field ${key}.`);
    known[field] = value as Input[string];
  }
  const absent = Object.entries(found.fields).find(([key, field]) => field.required && known[key] === undefined);
  if (absent) throw inputError("INVALID_INPUT", `${name} needs ${absent[0]}.`);
  return await found.run(tickets, known);
}
