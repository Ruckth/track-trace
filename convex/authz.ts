/** Role and resource rules shared by domain operations. Who may read a Ticket is written down in docs/identity.md. */
import type { Id } from "./_generated/dataModel";

export type StaffRole = "owner" | "staff";

/**
 * The live principal behind a protected call. Admission-derived actors always
 * carry the durable staffId or customerId; pure rule tests may omit staffId.
 */
export type Actor<CustomerId extends string = string, StaffId extends string = string, BusinessId extends string = string> =
  | { role: "staff"; staffId?: StaffId; staffRole?: StaffRole; customerId?: undefined; businessId?: undefined }
  // `businessId` cannot be left out, so nobody builds a customer by hand and forgets it: use `customerActor`.
  | { role: "customer"; customerId: CustomerId; businessId: BusinessId | undefined; staffId?: undefined };

/** What a protected call gets. */
export type LiveActor = Actor<Id<"customers">, Id<"staff">, Id<"businesses">>;

/** What decides who may read a Ticket, and nothing else. */
type OwnedDocument<CustomerId extends string = string, BusinessId extends string = string> = {
  ownerCustomerId?: CustomerId;
  businessId?: BusinessId;
  routingClassification?: { restricted: boolean };
};

/** The customer behind a live row of `customers`, with the business they belong to now. */
export function customerActor<CustomerId extends string, BusinessId extends string>(person: { _id: CustomerId; businessId?: BusinessId }) {
  return { role: "customer", customerId: person._id, ...(person.businessId === undefined ? {} : { businessId: person.businessId }) } as
    { role: "customer"; customerId: CustomerId; businessId: BusinessId | undefined; staffId?: undefined };
}

/** A staff actor whose current role is Owner. */
export function assertOwnerActor(actor: Actor<string>) {
  if (actor.role !== "staff") throw new Error("STAFF_ONLY");
  if (actor.staffRole !== "owner") throw new Error("OWNER_ONLY");
}

function isStaffActor(actor: Actor<string>) {
  return actor.role === "staff";
}

/**
 * Whether something with a customer on it belongs to this customer: the same business now. While either side has
 * no business yet (the backfill has not reached it), only the person themselves, as before there were businesses.
 */
export function belongsTo<CustomerId extends string, BusinessId extends string>(
  who: { customerId?: CustomerId; businessId?: BusinessId },
  doc: { ownerCustomerId?: CustomerId; businessId?: BusinessId },
) {
  if (who.businessId !== undefined && doc.businessId !== undefined) return who.businessId === doc.businessId;
  return doc.ownerCustomerId !== undefined && doc.ownerCustomerId === who.customerId;
}

/** The Ticket's own person, while it still belongs to their business. */
export function ownsTicket<CustomerId extends string, BusinessId extends string>(
  actor: Actor<CustomerId, string, BusinessId>,
  doc: OwnedDocument<CustomerId, BusinessId>,
) {
  return actor.role === "customer"
    && doc.ownerCustomerId !== undefined
    && doc.ownerCustomerId === actor.customerId
    && belongsTo(actor, doc);
}

/** Staff read everything; customers the Tickets of their business, and a Restricted one only when it is their own. */
export function canReadTicket<CustomerId extends string, BusinessId extends string>(
  actor: Actor<CustomerId, string, BusinessId>,
  doc: OwnedDocument<CustomerId, BusinessId>,
) {
  if (isStaffActor(actor)) return true;
  return doc.routingClassification?.restricted ? ownsTicket(actor, doc) : belongsTo(actor, doc);
}

/** A Ticket that has somebody on the customer's side, with or without a person. */
export function hasCustomer(doc: Pick<OwnedDocument, "ownerCustomerId" | "businessId">) {
  return doc.businessId !== undefined || doc.ownerCustomerId !== undefined;
}

/** Content mutations (edit, annotate, soft delete) follow read access. */
export function canWriteTicket<CustomerId extends string, BusinessId extends string>(
  actor: Actor<CustomerId, string, BusinessId>,
  doc: OwnedDocument<CustomerId, BusinessId>,
) {
  return canReadTicket(actor, doc);
}

/** Workflow controls (status, restore, cross-ticket listing). */
export function canUseStaffControls(actor: Actor<string>) {
  return isStaffActor(actor);
}

/**
 * A ticket a customer may not change is reported as missing, so mutations cannot
 * be used to probe which ticket ids exist.
 */
export function assertCanWriteTicket<CustomerId extends string, BusinessId extends string>(
  actor: Actor<CustomerId, string, BusinessId>,
  doc: OwnedDocument<CustomerId, BusinessId>,
) {
  if (!canWriteTicket(actor, doc)) throw new Error("TICKET_UNAVAILABLE");
}

export function assertStaffActor(actor: Actor<string>) {
  if (!canUseStaffControls(actor)) throw new Error("STAFF_ONLY");
}

export function assertCustomerActor<CustomerId extends string>(
  actor: Actor<CustomerId>,
): CustomerId {
  if (actor.role !== "customer") throw new Error("CUSTOMER_ONLY");
  return actor.customerId;
}

/**
 * Ownership stamped on a new ticket. A customer's comes from the session only: the client
 * never supplies it. `createTicketRecord` adds the business that person belongs to.
 */
export function newTicketOwnership<CustomerId extends string>(actor: Actor<CustomerId>) {
  return actor.role === "customer"
    ? { ownerCustomerId: actor.customerId, origin: "customer" as const }
    : { origin: "staff" as const };
}

/**
 * Staff use every active Project. A customer uses only the Projects they were
 * added to, and an archived Project takes no new Tickets from anyone.
 */
export function canUseProject(
  actor: Actor<string>,
  project: { archivedAt?: number },
  isMember: boolean,
) {
  if (project.archivedAt !== undefined) return false;
  return isStaffActor(actor) || isMember;
}

/** Actor columns stamped on audit events, receipts and upload intents. */
export function actorFields<CustomerId extends string, StaffId extends string>(actor: Actor<CustomerId, StaffId>) {
  return actor.role === "customer"
    ? { actorRole: "customer" as const, actorCustomerId: actor.customerId }
    : { actorRole: "staff" as const, ...(actor.staffId === undefined ? {} : { actorStaffId: actor.staffId }) };
}
