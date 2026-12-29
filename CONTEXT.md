# Ticket Tracking

This context describes how customers and staff track a reported issue from submission through resolution.

## Language

**Customer**:
Whoever the work is for, such as a clinic or a café. In code it is a row of `businesses`, and `customers` holds its people.
_Avoid_: Shop, account, company

**Person** (of a customer):
Somebody who signs in for a customer. A Ticket can also have one person of its own: who it came from, or who it is for.
_Avoid_: Ticket owner, member

**Restricted**:
A Ticket that its own person and staff read, and nobody else of the customer.

**Ticket**:
A customer-reported issue that staff tracks through a fixed workflow.
_Avoid_: Feedback, report, card

**New**:
A submitted Ticket that staff has not reviewed yet.

**Acknowledged**:
A Ticket that staff has reviewed and accepted, but has not started working on.
_Avoid_: Accepted, triaged

**In Progress**:
A Ticket that staff is actively investigating or fixing.
_Avoid_: Doing, working

**Waiting for Customer**:
A Ticket that cannot progress until the customer provides information or takes an action.
_Avoid_: Waiting, pending

**Resolved**:
A Ticket whose reported issue has been addressed; this is the terminal workflow state.
_Avoid_: Done, complete, closed
