/** The agent operations for callers that hold a Ticket key. Internal: only the key's HTTP routes run them. */
import { ticketKeyMutation, ticketKeyQuery } from "./functions";
import * as agent from "./domain/agent";

export const today = ticketKeyQuery({ name: "ticket_keys:today", ...agent.today });
export const overview = ticketKeyQuery({ name: "ticket_keys:overview", ...agent.overview });
export const find = ticketKeyQuery({ name: "ticket_keys:find", ...agent.find });
export const read = ticketKeyQuery({ name: "ticket_keys:read", ...agent.read });
export const change = ticketKeyMutation({ name: "ticket_keys:change", ...agent.change });
export const note = ticketKeyMutation({ name: "ticket_keys:note", ...agent.note });
export const same = ticketKeyMutation({ name: "ticket_keys:same", ...agent.same });
export const create = ticketKeyMutation({ name: "ticket_keys:create", ...agent.create });
export const version = ticketKeyMutation({ name: "ticket_keys:version", ...agent.version });

/** What the key may do, for the list of tools an app is shown. */
export const access = ticketKeyQuery({ name: "ticket_keys:access", args: {}, handler: ctx => ({ permission: ctx.permission }) });
