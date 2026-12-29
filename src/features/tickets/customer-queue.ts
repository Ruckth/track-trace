import type { Id } from "@convex/_generated/dataModel";
import type { TicketSummary } from "../../../shared/ticket-contracts";
import { answerState, type AnswerGiven } from "@/features/questions/answers-given";
import { formatTicketNumber } from "../../../shared/ticket-numbers";
import { customerTicketState, isMine } from "../../../shared/ticket-state";

type OpenAsk = NonNullable<TicketSummary["openAsks"]>[number];

/** Nearest needed-by day first, then the one that has waited longest. */
export function openAsksInOrder<T extends { neededBy?: number; sentAt: number }>(asks: T[] | undefined): T[] {
  return [...asks ?? []].sort((a, b) => (a.neededBy ?? Infinity) - (b.neededBy ?? Infinity) || a.sentAt - b.sentAt);
}

/** Those this reader can answer. */
export const myAsksInOrder = <T extends { neededBy?: number; sentAt: number }>(asks: T[] | undefined) => openAsksInOrder(asks?.filter(isMine));

const activityAt = (row: TicketSummary) => Math.max(row.updatedAt, row.latestReply?.at ?? 0);
const neededBy = (row: TicketSummary) => Math.min(...(row.openAsks ?? []).filter(isMine).map(ask => ask.neededBy ?? Infinity), Infinity);
const newestFirst = (a: TicketSummary, b: TicketSummary) => activityAt(b) - activityAt(a) || String(a._id).localeCompare(String(b._id));

/**
 * The home list: what waits for the customer, what was sent, what the team is on,
 * and what is fixed. Each issue appears once, whichever group delivered it.
 */
export function homeSections(rows: TicketSummary[]) {
  const unique = [...new Map(rows.map(row => [row._id, row])).values()];
  const inState = (...states: ReturnType<typeof customerTicketState>[]) => unique.filter(row => states.includes(customerTicketState(row)));
  return {
    yourTurn: inState("your_turn").sort((a, b) => {
      const first = neededBy(a), second = neededBy(b);
      return first === second ? newestFirst(a, b) : first - second;
    }),
    sent: inState("sent").sort(newestFirst),
    working: inState("working").sort(newestFirst),
    fixed: inState("fixed").sort(newestFirst),
  };
}

/** An issue answered from the list keeps its place in Your turn, as it was then, so the answer can be seen and changed there. */
export function withAnswers(rows: TicketSummary[], given: readonly AnswerGiven[], projectId: Id<"projects"> | undefined) {
  const shown = new Map(rows.map(row => [row._id, row]));
  for (const answer of given) {
    const live = rows.find(row => row._id === answer.ticketId);
    if (answer.row?.projectId === projectId && answer.row && !(live && customerTicketState(live) === "your_turn")
      && answerState(answer, live) !== "over") shown.set(answer.ticketId, answer.row);
  }
  return [...shown.values()];
}

/** What an issue in Your turn asks for. */
export type Turn = { kind: "questions" | "yesno" | "reply" | "fixed"; ask?: OpenAsk; /** Questions behind this one. */ others: number };
export function turnOf(row: TicketSummary): Turn {
  const [ask, ...others] = myAsksInOrder(row.openAsks);
  return { kind: ask?.kind ?? (row.status === "done" ? "fixed" : "reply"), ask, others: others.length };
}

/** The bold line. In Your turn it is what the team asked, so the row says what to do. */
export function firstLine(row: TicketSummary, turn?: Pick<Turn, "kind" | "ask">) {
  if (turn?.ask) return turn.ask.title;
  return (turn?.kind === "reply" && row.latestReply?.role === "staff" && row.latestReply.excerpt) || row.title;
}

/** The line under the bold one: who spoke last and what they said, or what a question is about. Never the bold words again. */
export type SecondLine = { kind: "topic" } | { kind: "fixed" } | { kind: "update" }
  | { kind: "said"; by: "you" | "team"; text: string; fromAnswers?: true; hasLink?: boolean; photos: number };
export function secondLine(row: TicketSummary, turn?: Pick<Turn, "kind" | "ask">): SecondLine | undefined {
  if (turn?.kind === "fixed") return { kind: "fixed" };
  if (turn && firstLine(row, turn) !== row.title) return { kind: "topic" };
  const reply = row.latestReply;
  if (turn?.kind === "reply" && reply?.role !== "staff") return { kind: "update" };
  if (reply) return { kind: "said", by: reply.role === "staff" ? "team" : "you", text: reply.excerpt, fromAnswers: reply.fromAnswers, hasLink: reply.hasLink, photos: reply.photos ?? 0 };
  // The topic is often made of the first words, so the line goes on after them.
  const said = (row.excerpt ?? "").trim(), topic = row.title.trim().replace(/…$/, "");
  const text = topic && said.startsWith(topic) ? said.slice(topic.length).trim() : said;
  if (!text && (said || !row.mediaCount)) return undefined;
  return { kind: "said", by: row.openedByStaff ? "team" : "you", text, photos: row.photoCount ?? 0 };
}

/** The next open ask in the Project once one has been answered. */
export function nextAsk(rows: TicketSummary[], currentAskId: string): { ticketId: Id<"tickets">; askId: OpenAsk["id"] } | undefined {
  for (const row of homeSections(rows).yourTurn) {
    const ask = myAsksInOrder(row.openAsks).find(item => item.id !== currentAskId);
    if (ask) return { ticketId: row._id, askId: ask.id };
  }
  return undefined;
}

/** Rows on this phone that contain every word. The server searches the others. */
export function loadedMatches(rows: TicketSummary[], query: string) {
  const words = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter(row => {
    const text = [row.title, row.excerpt, row.latestReply?.excerpt, formatTicketNumber(row.ticketNumber, row.projectKey)].join("\n").toLocaleLowerCase();
    return words.every(word => text.includes(word));
  });
}

/** The server's matches come below those already on screen: a row never moves away under a finger. */
export function addMatches(shown: TicketSummary[], matches: TicketSummary[]) {
  const byId = new Map(matches.map(row => [row._id, row]));
  const known = new Set(shown.map(row => row._id));
  return [...shown.map(row => byId.get(row._id) ?? row), ...matches.filter(row => !known.has(row._id))];
}

/** A short list needs no search field. */
export function showSearch(total: number, query: string) { return total >= 10 || query !== ""; }

export type UnreadItem = { ticketId: Id<"tickets">; kind: "status" | "ask" | "reply" | "reminder"; status?: TicketSummary["status"]; date: number };
export type UnreadReason = "newReply" | "newQuestions" | "reminder" | "fixedNews" | "updated";

/** "Fixed" is no news on an issue that is open again. On a finished one, only words the customer has not read are news. */
export function reasonFor(row: Pick<TicketSummary, "_id" | "status" | "customerCheck" | "openAsks" | "latestReply">, reasons: ReadonlyMap<Id<"tickets">, UnreadReason>) {
  const reason = reasons.get(row._id);
  if (reason === "newReply") return reason;
  return customerTicketState(row) === "fixed" || (reason === "fixedNews" && row.status !== "done") ? undefined : reason;
}

/** One reason in words per issue: that of its newest unread alert. */
export function unreadReasons(items: UnreadItem[]) {
  const reasons = new Map<Id<"tickets">, UnreadReason>();
  for (const item of [...items].sort((a, b) => b.date - a.date)) {
    if (reasons.has(item.ticketId)) continue;
    reasons.set(item.ticketId, item.kind === "reply" ? "newReply" : item.kind === "ask" ? "newQuestions"
      : item.kind === "reminder" ? "reminder" : item.status === "done" ? "fixedNews" : "updated");
  }
  return reasons;
}
