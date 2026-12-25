# Customer questions

Staff ask the customer of a Ticket for a decision, and the customer answers with a
few taps. Customers read "issue"; staff read "Ticket". An **ask** is either a set
of questions (`questions`) or a single yes/no question (`yesno`). It needs an
active Ticket with a customer owner in a usable Project, and works in the
text-only pilot. Anything a caller may not see is `ASK_UNAVAILABLE`.

Shared rules: `shared/customer-asks.ts`. Server: `convex/domain/asks.ts`,
`convex/domain/ask_hooks.ts` (status changes) and `convex/domain/turn.ts` (whose
turn it is). CLI: [ticket-cli.md](ticket-cli.md#customer-questions).

## States

| State | Meaning | Customer sees |
| --- | --- | --- |
| `draft` | Staff are writing it | Nothing |
| `open` | Sent and waiting | The questions |
| `answered` | Answered; editable until locked | The questions and answers |
| `withdrawn` | Withdrawn by staff, or by resolving the Ticket | That it was withdrawn, without its wording |

Sending moves the Ticket to Waiting and adds one post to the conversation. While an
ask is open it stands at the top of the Ticket, and the screens leave its post out of
the conversation; it appears there once answered or withdrawn.
Withdrawing the last open ask returns the Ticket to the status it had when a
question is what made it wait, unless a written reply is still requested or the
customer has written or answered something since. Staff can undo a withdrawal while
it is the Ticket's latest change (`asks:undoWithdraw`): the same question opens again,
and the customer is alerted only if they had never opened it.

The customer's state is one rule, `customerTicketState` in
`shared/ticket-state.ts`: **your turn** (an open ask, a written reply owed, or a
Resolved Ticket not yet checked), **fixed**, **sent** or **working**.
`customerQueueGroup` stores it as `waiting`, `done` or `active`.
A **fixed** issue is finished, so neither side lists it among the open ones: the customer's
list and the Board's Resolved lane keep it in a closed fold.

The preview (`latestReply`) and the turn are worked out from the messages, answers
and status events that still count (`currentReply`), never restored from a saved
copy. So a withdrawn question or an undone answer leaves nothing behind.

## The questions of a Plan

A [Plan](page-templates.md) with `decisions` brings its questions along. They are an ordinary
ask with a `pageId`, so states, alerts, locking and `./ticket answers` are the same. What differs:

- Publishing the page saves the draft. Staff see it as "sent when you share the page". It cannot
  be edited, removed or sent alone (`ASK_PAGE_PRIVATE`): the page is the source.
- Sharing the page with the customer sends page and questions in one transaction, as one
  message and one alert. When the questions cannot go out (`ASK_LIMIT`, `TICKET_RESOLVED`), the page
  stays with staff.
- Taking the page back withdraws open questions, and Undo opens the same ones. After an answer
  the page can be neither taken back nor removed (`PAGE_ANSWERED`), because the answer is about it.
- Price rows that can be switched on become one more question, "What would you like to add?".
  A price alone asks nothing.
- A question has one text for everybody, so a page in two languages asks in Thai.

The customer answers in the app with the page beside the question: on a phone the design is
above it. The page never sends an answer. The app tells it what is chosen (`PageShow` in
`shared/page-messages.ts`) and it shows that; "Not sure" shows the plan as it was proposed.
`shared/page-questions.ts` turns a plan into questions, and answers into what the page shows.
Afterwards the page shows what was chosen to the customer and to staff.

## Limits

10 questions, 2-6 options, 5 open asks and 5 drafts per Ticket, 50 asks per
Ticket in total, one reminder per ask per 24 hours, needed-by at most 366 days
ahead. Text limits are in `ASK_LIMITS`.

## Locking and automatic changes

All of these happen inside `applyTicketChange`:

- Staff starting work locks answered asks: the Ticket leaves Waiting, or moves to
  In Progress or Resolved.
- Resolving withdraws open asks and sets the "Is it fixed?" check (`asked`).
- Leaving Resolved clears the check.
- Undoing a status change unlocks and reopens exactly what that change did, and
  gives back whose turn it was and the customer's check.

The customer can confirm the fix, or say it is not fixed, which reopens the Ticket
to In Progress (the shop reward is reversed). Undoing that reopen restores
Resolved and the reward, while the reopen is still the latest Ticket event.
Tickets resolved earlier have no check but can still be reopened this way.

In the list and on the issue, a Yes/No or "Is it fixed?" answer replaces its buttons
with "You answered: … · Change" and keeps its place until the page is left. After "Not
yet" the customer may add one line, sent as an ordinary message. See [undo.md](undo.md).

## Questions from a step

"Ask customer" on a stuck step of a big Ticket sends its question and ready answers as a set of
one. It follows every rule above. The customer gets the question alone, with nothing about steps.

- While it is open, the step shows "With customer" and does not count as "needs you". Undo takes
  it back until the customer answers.
- The answer returns to the step. Staff use it with one tap or write another; only then does the
  step give it to the agent. `./ticket answers` marks these questions `fromStep` and prints no
  reply for them.
- Using an answer, or answering in its place, locks it. Undo opens it again, unless the Ticket has
  moved on. "Not sure" cannot be used; staff write the answer.
- A Ticket that waited only for its questions goes back to the status it had, once none is open and
  nothing the customer wrote is still to be read.
- Staff answering first, the agent moving the step or asking something else, and removing the part
  withdraw an open question. The same question sent again leaves it with the customer. Withdrawing
  it under Questions gives the step back to staff.

## Alerts

- Customer: every ask, staff message and reminder, plus status changes. The status
  preference controls only status items. Unread staff messages on one Ticket
  collapse into the newest.
- Staff: every customer message, answer, "fixed" and "not fixed", to the active
  assignee or otherwise the active intake team. Each person can turn
  "Customer replies" off. Unread items for one Ticket and person collapse into the
  newest, which remembers what it replaced: undoing an answer or a check brings an
  earlier unread message back.

## After deployment

Run the queue backfill once, because the meaning of the stored groups changed.
It works in batches: repeat with the returned `continueCursor` until `isDone`,
then require `missing` and `mismatched` to be 0 across all pages of the audit.

```bash
pnpm convex:local run customer_queue_migration:backfill
pnpm convex:local run customer_queue_migration:backfill '{"cursor":"<continueCursor>"}'
pnpm convex:local run customer_queue_migration:audit
```

These commands rehearse on the local backend. Running them on a shared deployment
is part of that deployment's authorized release.
