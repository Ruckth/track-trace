/**
 * A Ticket is a Problem or a Request. A Request needs a price and working days, an Owner's OK
 * and the customer's yes before work starts. Pure: the server, the screens and the CLI share it.
 */

export const TICKET_KINDS = ["problem", "request"] as const;
export type TicketKind = (typeof TICKET_KINDS)[number];

export const PRICE_LIMITS = { baht: 100_000_000, days: 250, line: 200 } as const;
export type Price = { baht: number; days: number; gets: string };

/** A whole number as people type it: "12,000", spaces and Thai digits. Undefined when it is not one. */
export function wholeNumber(text: string) {
  const plain = text.replace(/[๐-๙]/g, digit => String(digit.charCodeAt(0) - "๐".charCodeAt(0))).replace(/\s/g, "");
  return /^(\d+|\d{1,3}(,\d{3})+)$/.test(plain) ? Number(plain.replace(/,/g, "")) : undefined;
}

/** One line of words, or a stable code. */
export function oneLineOf(value: string, limit: number = PRICE_LIMITS.line) {
  const text = value.trim();
  if (!text || /[\r\n\u2028\u2029]/.test(text) || Array.from(text).length > limit) throw new Error("PRICE_INVALID");
  return text;
}

export function cleanPrice({ baht, days, gets }: Price): Price {
  if (!Number.isInteger(baht) || baht < 0 || baht > PRICE_LIMITS.baht
    || !Number.isInteger(days) || days < 1 || days > PRICE_LIMITS.days) throw new Error("PRICE_INVALID");
  return { baht, days, gets: oneLineOf(gets) };
}

export const samePrice = (a: Price, b: Price) => a.baht === b.baht && a.days === b.days && a.gets === b.gets;

type Marks = { price?: unknown; ok?: unknown; change?: unknown; yes?: unknown; without?: unknown };
export type StartNeed = "price" | "owner" | "customer";

/** What a Request still misses before work may start; undefined when nothing does. */
export function startNeeds({ kind, quote }: { kind?: TicketKind; quote?: Marks }): StartNeed[] | undefined {
  if (kind !== "request" || quote?.without) return undefined;
  const missing: StartNeed[] = [...(quote?.price ? [] : ["price" as const]), ...(quote?.ok ? [] : ["owner" as const]), ...(quote?.yes ? [] : ["customer" as const])];
  return missing.length ? missing : undefined;
}

/** A written price that both have not agreed to yet: only an Owner may then turn the Request into a Problem. */
export const priceHolds = ({ kind, quote }: { kind?: TicketKind; quote?: Marks }) =>
  kind === "request" && !!quote?.price && !quote.without && !(quote.ok && quote.yes);

/**
 * The customer said no, nobody let work go on without them and no yes came since:
 * closing such a Request claims no fix. Every place that would say "fixed" asks here.
 */
export const declined = ({ kind, quote }: { kind?: TicketKind; quote?: Marks & { no?: unknown } }) =>
  kind === "request" && !!quote?.no && !quote.without && !quote.yes;
/** Closed that way. */
export const declinedClose = (ticket: { status: string; kind?: TicketKind; quote?: Marks & { no?: unknown } }) =>
  ticket.status === "done" && declined(ticket);

/** A written price that no Owner has answered. */
export const waitsForOwner = ({ kind, quote }: { kind?: TicketKind; quote?: Marks }) =>
  kind === "request" && !!quote?.price && !quote.ok && !quote.change && !quote.without;

/** The customer's question. The amount never stands in its words: they reach lists, alerts and history. */
export const PRICE_ASK = {
  title: "ราคาและจำนวนวันทำงาน · Price and working days",
  prompt: "ให้เริ่มทำเลยไหม · Shall we start?",
} as const;
