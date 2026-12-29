/**
 * The order of the staff queue and the filters on it, shared by the server, which sorts
 * and filters all Tickets of a Project, and the screens.
 */

/** Larger than any time in milliseconds, so urgency always comes first. */
const URGENCY_STEP = 1e13;
/** Puts every resolved Ticket below every open one. */
const RESOLVED = 2e15;

/**
 * One number to read an index by, highest first: more urgent, then waiting longest. Open Tickets are
 * above zero and resolved ones below.
 */
export function queueKey(ticket: { status: string; urgencyScore?: number; createdAt: number }) {
  return ((ticket.urgencyScore ?? 0) + 1) * URGENCY_STEP - ticket.createdAt - (ticket.status === "done" ? RESOLVED : 0);
}

/** The lanes Today reads by. A resolved Ticket is in none. */
export type TodayLane =
  /** The customer spoke last, and somebody has it. */ "wrote" |
  /** The customer spoke last, and nobody has it. */ "wroteFree" |
  /** A price waits for an Owner's OK, and somebody has it. */ "price" |
  /** A price waits, and nobody has it. */ "priceFree" |
  /** Somebody has it. */ "taken" |
  /** Nobody has it. */ "free";

type Turn = { status: string; assigneeStaffId?: string; updatedAt: number; okWaits?: number; latestReply?: { role: string; at: number } };

/**
 * What Today's indexes read, written with every change that touches one of these facts. Quiet since:
 * the last change or message, whichever is later.
 */
export function todayKeys({ status, assigneeStaffId, updatedAt, okWaits, latestReply }: Turn): { todayLane: TodayLane | undefined; quietSince: number } {
  const wrote = latestReply?.role === "customer", free = assigneeStaffId === undefined;
  return {
    todayLane: status === "done" ? undefined : wrote ? free ? "wroteFree" : "wrote"
      : okWaits !== undefined ? free ? "priceFree" : "price" : free ? "free" : "taken",
    quietSince: Math.max(updatedAt, latestReply?.at ?? 0),
  };
}

/** A filter as the server reads it. Dates are already moments, so no side has to know the other's time zone. */
export type TicketCondition =
  | { all: TicketCondition[] }
  | { any: TicketCondition[] }
  | { not: TicketCondition }
  | { tags: string[] }
  /** A Ticket nobody chose a kind for is a Problem. */
  | { kind: string[] }
  | { status: string[] }
  /** Null: no urgency set. */
  | { urgency: [number, number] | null }
  | { createdAt: [number, number] }
  | { updatedAt: [number, number] };

export type Filtered = { tagIds?: readonly string[]; kind?: string; status: string; urgencyScore?: number; createdAt: number; updatedAt: number };

export function matchesCondition(row: Filtered, condition: TicketCondition): boolean {
  if ("all" in condition) return condition.all.every(child => matchesCondition(row, child));
  if ("any" in condition) return condition.any.some(child => matchesCondition(row, child));
  if ("not" in condition) return !matchesCondition(row, condition.not);
  if ("tags" in condition) return row.tagIds?.some(id => condition.tags.includes(id)) ?? false;
  if ("kind" in condition) return condition.kind.includes(row.kind ?? "problem");
  if ("status" in condition) return condition.status.includes(row.status);
  if ("urgency" in condition) {
    if (!condition.urgency) return row.urgencyScore === undefined;
    return row.urgencyScore !== undefined && row.urgencyScore >= condition.urgency[0] && row.urgencyScore <= condition.urgency[1];
  }
  const [field, [from, to]] = "createdAt" in condition ? ["createdAt" as const, condition.createdAt] : ["updatedAt" as const, condition.updatedAt];
  return row[field] >= from && row[field] < to;
}

const MAX_CONDITIONS = 50;

/** Reads a condition from a client, and refuses anything else: a filter nobody understands must not show everything. */
export function readCondition(value: unknown): TicketCondition {
  let left = MAX_CONDITIONS;
  const refuse = (): never => { throw new Error("INVALID_INPUT"); };
  const strings = (list: unknown) => Array.isArray(list) && list.length <= 100 && list.every(item => typeof item === "string") ? list as string[] : refuse();
  const range = (list: unknown) => Array.isArray(list) && list.length === 2 && list.every(Number.isFinite) ? list as [number, number] : refuse();
  const read = (node: unknown): TicketCondition => {
    if (--left < 0 || typeof node !== "object" || node === null || Object.keys(node).length !== 1) return refuse();
    const [[kind, inner]] = Object.entries(node);
    if (kind === "all" || kind === "any") return Array.isArray(inner) ? { [kind]: inner.map(read) } as TicketCondition : refuse();
    if (kind === "not") return { not: read(inner) };
    if (kind === "tags" || kind === "status" || kind === "kind") return { [kind]: strings(inner) } as TicketCondition;
    if (kind === "urgency") return { urgency: inner === null ? null : range(inner) };
    if (kind === "createdAt" || kind === "updatedAt") return { [kind]: range(inner) } as TicketCondition;
    return refuse();
  };
  return read(value);
}
