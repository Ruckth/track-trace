import type { Doc, Id } from "@convex/_generated/dataModel";
import type { TicketRequestInput } from "../../../shared/ticket-contracts";

type Person = { personId: Id<"customers">; name: string };
/** One of the customers and perhaps one of its people, or a name that becomes a new customer when it is saved. */
export type Picked = { businessId: Id<"businesses">; name: string; person?: Person } | { businessId?: undefined; name: string; person?: undefined };
export const customerArg = (picked: Picked) => picked.businessId
  ? { businessId: picked.businessId, ...(picked.person ? { personId: picked.person.personId } : {}) } : { name: picked.name };

export type TicketAbout = { customer: Picked | null; toldVia?: Doc<"tickets">["toldVia"];
  /** Only customers choose it when they write; theirs starts as "Something is wrong". */
  kind?: Doc<"tickets">["kind"] };
const nothing: TicketAbout = { customer: null };

/**
 * Who a new Ticket is for and how they told us, and a customer's problem-or-request choice. It lives as long as
 * its draft, and beside it: the draft itself does not know it.
 */
const chosen = new WeakMap<object, TicketAbout>();
const listeners = new Set<() => void>();
export const aboutOf = (draft: object) => chosen.get(draft) ?? nothing;
export function onAbout(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
export function changeAbout(draft: object, part: Partial<TicketAbout>) {
  chosen.set(draft, { ...aboutOf(draft), ...part });
  for (const listener of listeners) listener();
}

/** The window of an empty draft was closed, so the next one starts with nobody. */
export const forgetAbout = (draft: object) => {
  if (chosen.delete(draft)) for (const listener of listeners) listener();
};

/** What says who the Ticket is for goes with everything the draft sends itself. */
export function withAbout<Send extends { createTicket: (args: never) => unknown }>(send: Send, draft: object): Send {
  const { customer, toldVia, kind } = aboutOf(draft);
  const more: Pick<TicketRequestInput, "customer" | "toldVia" | "kind"> = { ...(customer ? { customer: customerArg(customer) } : {}), ...(toldVia ? { toldVia } : {}), ...(kind ? { kind } : {}) };
  const createTicket = send.createTicket as (args: object) => unknown;
  return { ...send, createTicket: (args: object) => createTicket({ ...args, ...more }) };
}
