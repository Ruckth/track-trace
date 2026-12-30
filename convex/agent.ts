/** Staff tool surface for the Ticket SDK and CLI: one round trip per agent step. */
import { staffMutation, staffQuery } from "./functions";
import * as agent from "./domain/agent";

export const today = staffQuery({ name: "agent:today", ...agent.today });
export const overview = staffQuery({ name: "agent:overview", ...agent.overview });
export const find = staffQuery({ name: "agent:find", ...agent.find });
export const read = staffQuery({ name: "agent:read", ...agent.read });
export const change = staffMutation({ name: "agent:change", ...agent.change });
export const version = staffMutation({ name: "agent:version", ...agent.version });
export const note = staffMutation({ name: "agent:note", ...agent.note });
export const same = staffMutation({ name: "agent:same", ...agent.same });
