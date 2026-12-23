import { actorQuery, customerMutation, staffMutation } from "./functions";
import * as asks from "./domain/asks";

export const forTicket = actorQuery({ name: "asks:forTicket", ...asks.forTicket });
export const get = actorQuery({ name: "asks:get", ...asks.get });
export const saveDraft = staffMutation({ name: "asks:saveDraft", ...asks.saveDraft });
export const deleteDraft = staffMutation({ name: "asks:deleteDraft", ...asks.deleteDraft });
export const send = staffMutation({ name: "asks:send", ...asks.send });
export const sendYesNo = staffMutation({ name: "asks:sendYesNo", ...asks.sendYesNo });
export const withdraw = staffMutation({ name: "asks:withdraw", ...asks.withdraw });
export const undoWithdraw = staffMutation({ name: "asks:undoWithdraw", ...asks.undoWithdraw });
export const remind = staffMutation({ name: "asks:remind", ...asks.remind });
export const markSeen = customerMutation({ name: "asks:markSeen", ...asks.markSeen });
export const answer = customerMutation({ name: "asks:answer", ...asks.answer });
export const retract = customerMutation({ name: "asks:retract", ...asks.retract });
export const confirmFixed = customerMutation({ name: "asks:confirmFixed", ...asks.confirmFixed });
export const undoConfirmFixed = customerMutation({ name: "asks:undoConfirmFixed", ...asks.undoConfirmFixed });
