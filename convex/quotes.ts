import { ownerMutation, staffMutation, staffQuery } from "./functions";
import * as quotes from "./domain/quotes";

export const forTicket = staffQuery({ name: "quotes:forTicket", ...quotes.forTicket });
export const waiting = staffQuery({ name: "quotes:waiting", ...quotes.waiting });
export const setKind = staffMutation({ name: "quotes:setKind", ...quotes.setKind });
export const write = staffMutation({ name: "quotes:write", ...quotes.write });
export const send = staffMutation({ name: "quotes:send", ...quotes.send });
export const undo = staffMutation({ name: "quotes:undo", ...quotes.undo });
export const ok = ownerMutation({ name: "quotes:ok", ...quotes.ok });
export const change = ownerMutation({ name: "quotes:change", ...quotes.change });
export const goOn = ownerMutation({ name: "quotes:goOn", ...quotes.goOn });
