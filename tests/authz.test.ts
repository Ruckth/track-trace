import assert from "node:assert/strict";
import test from "node:test";
import {
  actorFields,
  assertCanWriteTicket,
  assertOwnerActor,
  assertCustomerActor,
  assertStaffActor,
  canReadTicket,
  canUseProject,
  canUseStaffControls,
  canWriteTicket,
  hasCustomer,
  newTicketOwnership,
  ownsTicket,
} from "../convex/authz";
import { actorFromAdmission, googleFlowAdmissible } from "../convex/identity_rules";

const live = { status: "active" as const, generation: 2 };
function admitted(principal: "staff" | "customer", id: string, businessId?: string) {
  return actorFromAdmission({
    sessionUserId: "user_1",
    admission: { principal, userId: "user_1", generation: 2, ...(principal === "staff" ? { staffId: id } : { customerId: id }) },
    staff: { ...live, userId: "user_1", role: "staff" },
    customer: { ...live, userId: "user_1", ...(businessId ? { businessId } : {}) },
  });
}
const staff = admitted("staff", "staff_1");
const alice = admitted("customer", "customer_alice");
const bob = admitted("customer", "customer_bob");

const staffTicket = {};
const aliceTicket = { ownerCustomerId: "customer_alice" };
const bobTicket = { ownerCustomerId: "customer_bob" };

test("admission maps a live session to exactly one active principal at its generation", () => {
  assert.deepEqual(staff, { role: "staff", staffId: "staff_1", staffRole: "staff" });
  assert.deepEqual(alice, { role: "customer", customerId: "customer_alice" });
  const base = { sessionUserId: "user_1", admission: { principal: "customer" as const, userId: "user_1", customerId: "c", generation: 2 }, customer: { ...live, userId: "user_1" } };
  assert.throws(() => actorFromAdmission({ ...base, sessionUserId: null }), /SESSION_EXPIRED/);
  assert.throws(() => actorFromAdmission({ ...base, admission: null }), /SESSION_EXPIRED/);
  assert.throws(() => actorFromAdmission({ ...base, sessionUserId: "user_2" }), /SESSION_EXPIRED/);
  assert.throws(() => actorFromAdmission({ ...base, admission: { ...base.admission, revokedAt: 1 } }), /SESSION_EXPIRED/);
  assert.throws(() => actorFromAdmission({ ...base, customer: { ...base.customer, generation: 3 } }), /SESSION_EXPIRED/);
  assert.throws(() => actorFromAdmission({ ...base, customer: { ...base.customer, status: "disabled" } }), /SESSION_EXPIRED/);
  // A customer admission never yields staff, and a pending identity yields nothing.
  assert.throws(() => actorFromAdmission({ ...base, admission: { ...base.admission, principal: "staff" } }), /SESSION_EXPIRED/);
  assert.throws(() => actorFromAdmission({ ...base, admission: { principal: "pending", userId: "user_1", generation: 0 } }), /IDENTITY_PENDING/);
});

test("a Google flow admits a known principal only after its last transition", () => {
  assert.equal(googleFlowAdmissible(11, { status: "active", validAfter: 10 }), true);
  assert.equal(googleFlowAdmissible(10, { status: "active", validAfter: 10 }), false);
  assert.equal(googleFlowAdmissible(11, { status: "disabled", validAfter: 10 }), false);
});

test("Owner administration requires the Owner role, not only staff", () => {
  assert.doesNotThrow(() => assertOwnerActor({ role: "staff", staffRole: "owner" }));
  assert.throws(() => assertOwnerActor(staff), /OWNER_ONLY/);
  assert.throws(() => assertOwnerActor(alice), /STAFF_ONLY/);
});

test("staff read and write every ticket, including staff-created ones without owners", () => {
  for (const ticket of [staffTicket, aliceTicket, bobTicket]) {
    assert.equal(canReadTicket(staff, ticket), true);
    assert.equal(canWriteTicket(staff, ticket), true);
  }
  assert.equal(canUseStaffControls(staff), true);
  assert.doesNotThrow(() => assertStaffActor(staff));
});

test("customers reach only their own tickets", () => {
  assert.equal(ownsTicket(alice, aliceTicket), true);
  assert.equal(ownsTicket(alice, bobTicket), false);
  assert.equal(canReadTicket(alice, aliceTicket), true);
  assert.equal(canWriteTicket(alice, aliceTicket), true);

  assert.equal(canReadTicket(alice, bobTicket), false);
  assert.equal(canWriteTicket(alice, bobTicket), false);
  assert.equal(canReadTicket(bob, aliceTicket), false);
});

test("staff-created Tickets without an owner stay invisible to customers", () => {
  assert.equal(ownsTicket(alice, staffTicket), false);
  assert.equal(canReadTicket(alice, staffTicket), false);
  assert.equal(canWriteTicket(alice, staffTicket), false);
});

test("mutating another customer's ticket is reported as missing, not forbidden", () => {
  assert.throws(() => assertCanWriteTicket(alice, bobTicket), /TICKET_UNAVAILABLE/);
  assert.throws(() => assertCanWriteTicket(alice, staffTicket), /TICKET_UNAVAILABLE/);
  assert.doesNotThrow(() => assertCanWriteTicket(alice, aliceTicket));
});

test("staff controls are closed to customers", () => {
  assert.equal(canUseStaffControls(alice), false);
  assert.throws(() => assertStaffActor(alice), /STAFF_ONLY/);
  assert.throws(() => assertCustomerActor(staff), /CUSTOMER_ONLY/);
  assert.equal(assertCustomerActor(alice), "customer_alice");
});

test("ownership and actor columns are derived from the actor alone", () => {
  assert.deepEqual(newTicketOwnership(alice), {
    ownerCustomerId: "customer_alice",
    origin: "customer",
  });
  assert.deepEqual(newTicketOwnership(staff), { origin: "staff" });
  assert.deepEqual(actorFields(alice), { actorRole: "customer", actorCustomerId: "customer_alice" });
  assert.deepEqual(actorFields(staff), { actorRole: "staff", actorStaffId: "staff_1" });
  assert.deepEqual(actorFields({ role: "staff" }), { actorRole: "staff" });
});

/**
 * Integration-style check: the same rule table the Convex handlers call, applied
 * to every action a customer might attempt on someone else's ticket.
 */
test("no customer path grants access to a ticket they do not own", () => {
  assert.equal(canReadTicket(alice, bobTicket), false);
  const attempts: Array<() => unknown> = [
    () => assertCanWriteTicket(alice, bobTicket),
    () => assertStaffActor(alice),
  ];
  for (const attempt of attempts) assert.throws(attempt);
});

test("staff use every active Project; customers only ones they were added to", () => {
  const customer = admitted("customer", "c1");
  const active = {};
  const archived = { archivedAt: 1 };
  assert.equal(canUseProject(staff, active, false), true);
  assert.equal(canUseProject(customer, active, true), true);
  assert.equal(canUseProject(customer, active, false), false);
  assert.equal(canUseProject(staff, archived, false), false);
  assert.equal(canUseProject(customer, archived, true), false);
});

test("a Ticket belongs to a customer, and a Restricted one to its own person", () => {
  const nok = admitted("customer", "nok", "clinic"), som = admitted("customer", "som", "clinic"), ploy = admitted("customer", "ploy", "dental");
  const restricted = { routingClassification: { restricted: true } };
  const readers = (ticket: Parameters<typeof canReadTicket>[1]) => [nok, som, ploy].map(person => canReadTicket(person, ticket));
  assert.deepEqual(nok, { role: "customer", customerId: "nok", businessId: "clinic" });
  assert.deepEqual(readers({ businessId: "clinic", ownerCustomerId: "nok" }), [true, true, false]);
  assert.deepEqual(readers({ businessId: "clinic", ownerCustomerId: "nok", ...restricted }), [true, false, false]);
  // No own person: everybody of the customer, and nobody once it is Restricted.
  assert.deepEqual(readers({ businessId: "clinic" }), [true, true, false]);
  assert.deepEqual(readers({ businessId: "clinic", ...restricted }), [false, false, false]);
  // Its person belongs to another customer now.
  assert.deepEqual(readers({ businessId: "dental", ownerCustomerId: "nok" }), [false, false, true]);
  assert.deepEqual(readers({ businessId: "dental", ownerCustomerId: "nok", ...restricted }), [false, false, false]);
  assert.equal(ownsTicket(nok, { businessId: "dental", ownerCustomerId: "nok" }), false);
  assert.equal(ownsTicket(som, { businessId: "clinic", ownerCustomerId: "nok" }), false);
});

test("a missing customer opens nothing to anybody but the Ticket's own person", () => {
  const nok = admitted("customer", "nok", "clinic"), before = admitted("customer", "nok"), som = admitted("customer", "som", "clinic");
  for (const ticket of [{ ownerCustomerId: "nok" }, { ownerCustomerId: "nok", routingClassification: { restricted: true } }]) {
    assert.deepEqual([nok, before, som].map(person => canReadTicket(person, ticket)), [true, true, false]);
  }
  // The Ticket is brought over and its person is not yet.
  assert.deepEqual([before, admitted("customer", "som")].map(person => canReadTicket(person, { businessId: "clinic", ownerCustomerId: "nok" })), [true, false]);
  assert.equal(canReadTicket(admitted("customer", "som"), { businessId: "clinic" }), false);
  assert.deepEqual([{}, { businessId: "clinic" }, { ownerCustomerId: "nok" }].map(ticket => hasCustomer(ticket)), [false, true, true]);
});
