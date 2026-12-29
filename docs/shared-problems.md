# One problem, many customers

Staff can put Tickets of one Project that have the same problem under one **shared
problem**. Each Ticket keeps its number, chat, person and history, and is in at
most one. No customer ever learns of it: no customer query, message, page, report
or export reads `sharedProblems`, `sharedSends` or `tickets.sharedId`, and its
title is for the team only. Only the words staff write for all go out.

## Putting together

- On a Ticket, **Same problem as…** offers up to five that look alike: open ones
  and those resolved in the last 30 days of the Project, plus existing shared
  problems. There is also a search field. A person always chooses.
- A new Ticket that looks very much like an existing shared problem shows one
  line, "Same as …? 4 customers". Nothing happens by itself.
- Taking a Ticket out has Undo.
- From the command line: `./ticket same POS-7 POS-12`. The first one names it.

## For all

**Reply to all**, **Set a day** and **Fixed for all** are many single sends. Each
goes through the operation staff use by hand on that Ticket, so its checks,
history, app news and LINE news are the same.

- The screen says how many customers and messages before anything is pressed.
  "Customers" counts businesses (or the one person of a Ticket without one).
- Nothing leaves for ten seconds; Undo takes it all back.
- One refused Ticket (archived, taken out, resolved, no customer, a Request without
  an agreed price, a Request the customer said no to, another customer by now, a new question) does not stop the
  others. It is listed with why, and Try again.
- Pressing twice, two people at once, a retry or Undo never send twice.
- A Restricted Ticket gets nothing unless somebody ticks it.
- **Fixed for all** asks the closing lines once. Photos belong to one Ticket, so
  none go. "Not yet" from one customer reopens their own Ticket only, and the
  shared problem says that one came back.
- A LINE message is retried as any other. When LINE refuses it, or the month's messages are used up, the Ticket is
  listed with "LINE did not get it". The words stand in the Ticket, so there is no Try again.
- A shared problem that everybody was taken out of is removed, with its sends and their words, by an hourly job
  once it has been empty for an hour.

## Code

`convex/domain/same.ts` holds the rules, `convex/same_schema.ts` the two tables,
`src/features/same/` the screens. `customers` and `tickets` on a shared problem are
recounted when a member changes. When the last Ticket is deleted, the shared
problem goes with it.
