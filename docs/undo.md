# Taking something back

One rule for every action in the app:

1. **Can the server put it back?** Do it at once and offer Undo. No question first.
2. **Does somebody read it at once, outside the app or as a customer?** Hold it for
   a few seconds, then send.
3. **Can nothing bring it back?** Ask first, say what is lost, and name the button
   after the action.

## Undo after the fact

- **A Ticket's latest change.** Status, assignment and withdrawn questions show Undo
  in a toast for 10 seconds and beside the Ticket's status for as long as the change is
  the latest one (`src/features/tickets/last-change.ts`). The server refuses an Undo once
  the Ticket has changed again, so the line goes away when anyone changes it.
  `ticket_routing:undoAssign` and `asks:undoWithdraw` check this themselves. Undoing an
  assignment gives the Ticket back to the same person even if they are away; the Ticket
  then says that its assignment needs a review. When the person changes, what the
  customer said meanwhile (`customerNews` on the Ticket) becomes that person's alert.
  A withdrawal remembers the unread alerts it removed that the customer could still see,
  and its Undo brings back those.
- **A customer's one-tap answer.** Yes/No and "Is it fixed?" keep their place and
  say "You answered: … · Change" (`src/features/questions/answers-given.ts`). A new
  visit starts clean. Once the team starts, the answer is locked.
- **An issue the customer archived.** Undo in the notice, then "Archived issues"
  under the list until its files may be deleted (`tickets:ownArchivedTickets`,
  `tickets:restoreOwnTicket`). A customer can bring back only what they archived
  themselves; staff can restore any archived Ticket.
- **The question editor** has Undo and Redo buttons. The draft on screen is always
  the one that is saved.
- **A LINE chat.** Approved and rejected chats can return to "Waiting for you", and
  a rejected chat can still be approved. Undo names the exact decision it takes back
  (the chat's `assistantRevision`), so it never undoes a later one or a colleague's.
  Approving a rejected chat says so, so an old page cannot approve over a rejection.
  Undo ends intake: approving again asks for it again.

## Held for a moment

`HeldAction` (`src/lib/held-action.ts`) waits 5 seconds and offers a way to stop, or
to send now. Staff replies and LINE replies use it. Opening another screen does not
stop the message. Hiding the page sends it, because a phone may drop a hidden page,
and closing the page asks first until the message and its files have arrived.

- Resolving or archiving a Ticket sends its held reply first and waits for its files.
  So does any status change when the reply carries files or a question, because those
  change the Ticket too. A plain reply keeps waiting and can still be stopped. The
  change then expects the version that the reply itself left behind, so the server
  still refuses it when somebody else changed the Ticket meanwhile. If the Ticket
  cannot be read again after that, resolving stops and says so, because nobody has
  seen what it would end.
- Resolving names the open questions the person saw, and the server refuses when there
  is another one by then. Undo does not resolve over a question asked since either.
- Undo leaves a held question waiting. It goes afterwards, and the Ticket waits for
  the answer, as after any question.
- Signing out does so for every held action, LINE replies too, and stays signed in
  when one did not go. A staff reply that failed earlier is named before it is lost.
- A reply that did not go says so wherever the person is by then, in another Project
  too. The message names its Ticket.

Sharing a template page is held too, because the customer gets a message with it. Taking
the page back happens at once and offers Undo, which shares it again without a second message.

Customers' own replies are not held.
A double click on Send still waits: Send now takes effect half a second later.

Dismissing a LINE suggestion waits 10 seconds in the browser, because the server
erases the customer's words at once. Coming back to the suggestions within that time
still offers Undo.

## Asked first

Revoking an invitation link, disabling a customer's access, removing a member,
disconnecting the AI provider (with Pause as the main button), removing a LINE chat,
revoking a page link, and resolving a Ticket that still has open questions or steps.
Closing a Ticket from a LINE suggestion does not ask: the suggestion names the open
questions and steps before the button, and the 5 seconds are there to stop it. When
that open work changed meanwhile, the server refuses and the suggestion shows it anew.
