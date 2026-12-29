import assert from "node:assert/strict";
import test from "node:test";
import { customerTicketState, expectsPlainAnswer, ticketCustomerQueueGroup, type CustomerTurn } from "../shared/ticket-state";

const reply = (awaitingCustomer: boolean, answeredCustomerRequest?: boolean) => ({ awaitingCustomer, answeredCustomerRequest });

test("a written answer is owed for a request, or for a Waiting Ticket with nothing else to answer", () => {
  assert.equal(expectsPlainAnswer({ status: "waiting" }), true);
  assert.equal(expectsPlainAnswer({ status: "waiting", openAsks: [] }), true);
  assert.equal(expectsPlainAnswer({ status: "waiting", openAsks: [1] }), false);
  assert.equal(expectsPlainAnswer({ status: "waiting", latestReply: reply(false, true) }), false);
  assert.equal(expectsPlainAnswer({ status: "waiting", openAsks: [1], latestReply: reply(true) }), true);
  assert.equal(expectsPlainAnswer({ status: "in_progress", latestReply: reply(true) }), false);
});

test("the customer's state and queue group come from one rule", () => {
  const cases: [CustomerTurn, ReturnType<typeof customerTicketState>, ReturnType<typeof ticketCustomerQueueGroup>][] = [
    [{ status: "new" }, "sent", "active"],
    [{ status: "acknowledged" }, "working", "active"],
    [{ status: "in_progress" }, "working", "active"],
    [{ status: "in_progress", openAsks: [1] }, "your_turn", "waiting"],
    // A question only a colleague can answer is not this reader's turn.
    [{ status: "waiting", openAsks: [{ theirs: "nok" }] }, "working", "active"],
    [{ status: "waiting", openAsks: [{ theirs: "" }, {}] }, "your_turn", "waiting"],
    [{ status: "waiting" }, "your_turn", "waiting"],
    [{ status: "waiting", latestReply: reply(false, true) }, "working", "active"],
    [{ status: "done" }, "fixed", "done"],
    [{ status: "done", customerCheck: "asked" }, "your_turn", "waiting"],
    [{ status: "done", customerCheck: "confirmed" }, "fixed", "done"],
  ];
  for (const [ticket, state, group] of cases) {
    assert.equal(customerTicketState(ticket), state, JSON.stringify(ticket));
    assert.equal(ticketCustomerQueueGroup(ticket), group, JSON.stringify(ticket));
  }
});
