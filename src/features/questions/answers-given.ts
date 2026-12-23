import type { Id } from "@convex/_generated/dataModel";
import type { TicketSummary } from "../../../shared/ticket-contracts";
import { customerTicketState } from "../../../shared/ticket-state";

type QuickAsk = NonNullable<TicketSummary["openAsks"]>[number];

/** One tap on Yes/No or "Is it fixed?". The question stays on screen with this answer until the page is left. */
export type AnswerGiven = {
  /** The question for a yes/no answer, the issue for "Is it fixed?". */
  key: string;
  ticketId: Id<"tickets">;
  yes: boolean;
  /** Absent for "Is it fixed?". */
  ask?: QuickAsk;
  /** The issue as the answer left it. A different status means the team has moved on. */
  status: TicketSummary["status"];
  version: number;
  /** It can no longer change: the server said so, or the team was seen starting work. */
  locked?: true;
  /** What they added after "Not yet". */
  note?: string;
  /** The row of the home list it was given from, which keeps its place there. */
  row?: TicketSummary;
};

let given: readonly AnswerGiven[] = [];
const listeners = new Set<() => void>();
function set(next: readonly AnswerGiven[]) {
  given = next;
  listeners.forEach(listener => listener());
}

export const answersGiven = () => given;
export function onAnswersGiven(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function rememberAnswer(answer: AnswerGiven) {
  set(given.some(item => item.key === answer.key) ? given.map(item => item.key === answer.key ? answer : item) : [...given, answer]);
}
export function changeAnswer(key: string, change: Partial<Pick<AnswerGiven, "locked" | "note">>) {
  set(given.map(item => item.key === key ? { ...item, ...change } : item));
}
export function forgetAnswer(key: string) {
  if (given.some(item => item.key === key)) set(given.filter(item => item.key !== key));
}
/** The issue left the list, and its answers with it. */
export function forgetAnswersOf(ticketId: string) {
  if (given.some(item => item.ticketId === ticketId)) set(given.filter(item => item.ticketId !== ticketId));
}
export function forgetAnswers() {
  if (given.length) set([]);
}

type Live = Pick<TicketSummary, "status" | "openAsks" | "customerCheck" | "latestReply">;

/** `over`: the team has asked something newer, so the old answer leaves the screen. */
export function answerState(answer: AnswerGiven, live: Live | undefined): "open" | "locked" | "over" {
  const locked = answer.locked || (live !== undefined && (live.status !== answer.status
    || (!answer.ask && answer.yes && live.customerCheck !== "confirmed")));
  if (live && customerTicketState(live) === "your_turn" && (locked || !answer.ask)) return "over";
  return locked ? "locked" : "open";
}

/** Once the team has moved on an answer stays locked, also when the issue waits again for something newer. */
export function keepLocks(rows: readonly TicketSummary[]) {
  const passed = given.filter(answer => !answer.locked && rows.some(row => row._id === answer.ticketId && answerState(answer, row) !== "open"));
  if (passed.length) set(given.map(answer => passed.includes(answer) ? { ...answer, locked: true } : answer));
}
