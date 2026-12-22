import { staffMutation, staffQuery } from "./functions";
import * as steps from "./domain/steps";

export const forTicket = staffQuery({ name: "steps:forTicket", ...steps.forTicket });
export const history = staffQuery({ name: "steps:history", ...steps.history });
export const links = staffQuery({ name: "steps:links", ...steps.links });
export const read = staffQuery({ name: "steps:read", ...steps.read });
export const savePlan = staffMutation({ name: "steps:savePlan", ...steps.savePlan });
export const update = staffMutation({ name: "steps:update", ...steps.update });
export const approve = staffMutation({ name: "steps:approve", ...steps.approve });
export const edit = staffMutation({ name: "steps:edit", ...steps.edit });
export const decide = staffMutation({ name: "steps:decide", ...steps.decide });
export const undo = staffMutation({ name: "steps:undo", ...steps.undo });
