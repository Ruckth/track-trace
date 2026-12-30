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
| Customer's yes | The Ticket's own person | **Yes** or **No**, on the Request's own question only. A yes on a [priced page](line-bots.md#pictures-guides-and-prices) does not count: the page can name another price |
| Work starts | Staff | **Start work** |

- Until both have said yes, a move to *in progress* is refused and the screen says
  what is missing. Approving a step plan still approves it and leaves the status.
  Reopening a resolved Request, a customer's "not fixed" and Undo are not held.
- An Owner can **go on without** them, with a reason that stays in the history.
- Once a price is written and not yet agreed by both, only an Owner turns the
  Request into a Problem, and only in the app. Before that any staff member can.
- A Ticket that becomes a Request while in progress keeps its status, and the
  fourth mark says that work started before the yes.
- A changed price needs both again, and the earlier question is taken back.
- Undo of a price step gives back the question that was open.
- After a no, staff choose: **Close this Request** with the reason as the closing
  line, or **New price**. A closed one is nowhere called fixed: it asks no "Is it
  fixed?", customers read "Not going ahead", LINE's lists and story leave it out
  or say so, and fixed counts and the monthly report skip it. An Owner going on
  without, or a later yes, ends that (`declined` in `shared/request.ts`).
- With no person of the customer on the Ticket, choose one, then **Ask the customer**.
  Only the own person answers, yes or no; colleagues read who decides. Another
  person of the same customer is alerted to the open question.
- When the Ticket goes to another customer, the yes and the open question go, and
  the new customer cannot read them, unless the same person goes with the Ticket.
  Undo of the change gives them back if nothing was said or changed since.
  Otherwise it is refused, and says that the price has to be asked again.
- Once both have said yes, the planned day is offered from the working days.

An Owner finds the waiting ones in **Today**, under **Price waits for your OK**
(longest first, whoever has the Ticket, also when the customer wrote after the price),
and gets an alert. For everybody else such a Ticket stands where any Ticket would. The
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
