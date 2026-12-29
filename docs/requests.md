# Requests

A Ticket is a **Problem** or a **Request** (`kind`). Without a choice it behaves
like a Problem. Customers choose in New issue: "Something is wrong" or "I'd like
something new". Staff change it among the facts under the title, with history and
Undo, and filter the list by it. A Ticket from LINE starts without a kind.

## Four marks

| Mark | Who | What happens |
| --- | --- | --- |
| Price and days | Staff or an agent | Price in baht (0 is "Free"), working days, one line on what the customer gets |
| Owner's OK | An Owner | **OK**, or **Change** with a line. An Owner who writes the price in the app has said OK with it. The Ticket's own person is then asked |
| Customer's yes | The Ticket's own person | **Yes** or **No**, on the question or on a priced page sent since the price was written |
| Work starts | Staff | **Start work** |

- Until both have said yes, a move to *in progress* is refused and the screen says
  what is missing. Approving a step plan still approves it and leaves the status.
  Reopening a resolved Request, a customer's "not fixed" and Undo are not held.
- An Owner can **go on without** them, with a reason that stays in the history.
- A changed price needs both again, and the earlier question is taken back.
- After a no, staff choose: **Close this Request** with the reason as the closing
  line, or **New price**. A closed one asks no "Is it fixed?", is not told to LINE
  as fixed and is left out of the monthly report's fixes.
- With no person of the customer on the Ticket, choose one, then **Ask the customer**.
  Colleagues can say no; only the own person says yes, as for [priced pages](line-bots.md#pictures-guides-and-prices).
- Once both have said yes, the planned day is offered from the working days.

Owners see **Price OK** above the list while a price waits, and get an alert. The
Owner who asks for a change sends one back to whoever wrote the price
([staff alerts](staff-push.md#prices-of-a-request)).

## Where the amount is

Only on the Ticket (`quote`) and on the question asked of the customer
(`customerAsks.price`). It is in no title, prompt, alert, push, LINE message,
log or monthly report. A LINE group hears only that there is a price, and later
that it was accepted.

Agents write a price with `./ticket update --price` and read the marks with `get`.
They have no way to give the Owner's OK or the customer's yes, also not with an
Owner's sign-in or key. The code is in `convex/domain/quotes.ts` and
`shared/request.ts`.
