# User-flow audit

A repeatable check that the 10 core Ticket flows stay easy for a first-time user.
Run it after any change to the customer or staff workspace, and keep every flow
at **8/10 or higher**.

## Run the recorder

From a prepared worktree (`pnpm agent:new <name>` or `pnpm agent:setup`):

1. Configure local fixtures and seed this worktree's backend once. The quickest
   way is one short browser check, which sets the local-only fixture settings
   (media cleanup disabled) and seeds the POS and APP Projects:
   `pnpm test:browser --grep "customer navigation does not expose staff health"`
2. Start the app on this worktree's local backend: `pnpm dev`
   Wait for "Convex functions ready!": the web server restarts once before that.
3. In another terminal: `pnpm ux:audit`

The recorder signs in with local fixture identities, creates its own data, and
writes a video per flow plus a screenshot and step log per step to
`test-results/ux-audit/` (gitignored). It only talks to loopback ports and never
reaches shared development or production.

It also checks each case and prints a table, saved as `summary.md` in the same
folder. The command fails when a case:

- stops before the end;
- needs more activations than its budget (`budgets` in `scripts/ux-audit/record.mjs`);
- logs a page error;
- shows a screen wider than the window;
- on a phone, has a control smaller than 44×44 px, counting the label or row that also reacts to the tap.

Each workspace is opened once before the first case, so the first load does not
count. A step that times out on a busy computer is tried again, up to three
times in all; the table shows how many attempts each case took. Any other
failure stops the case at once. The table finds mistakes; it does not score.
Score from the videos and screenshots.

- `AUDIT_CASES=F1,F3` or `AUDIT_CASES=F1-phone-th,F5-desktop-en` runs a subset.
- `AUDIT_LOOK=dark` records with a phone or computer that is set to dark. Customers follow it.
- `AUDIT_OUTPUT=<dir>` writes somewhere else.
- `AUDIT_HOLD_MS=<ms>` changes the pause between steps (default 600).
- `AUDIT_TIMEOUT_MS=<ms>` changes how long one step may take (default 10000).

## The 10 flows

| ID | Role | Flow | Success means |
|---|---|---|---|
| F1 | Customer | Send a text-only Ticket: New issue → one question → submit → the new Ticket opens with its number | ≤3 activations, Project visible, clear confirmation |
| F2 | Customer | Send a Ticket with images: choose/paste/drag, reorder, remove, add notes on an image, submit | Limits shown up front, notes understandable without help, phone editor usable |
| F3 | Customer | Find and follow my Tickets: filters, open detail, read status, media, notes, history | Status and next action obvious at a glance; detail reads summary-first |
| F4 | Customer | Answer a staff request: notice it, read the question, reply; staff see the reply | Customer can tell what staff need and how to respond |
| F5 | Staff | Work the Board: scan, open, change status, undo, go to next | One activation per status change, undo available, context kept |
| F6 | Staff | Score urgency (1–100), edit description, copy Ticket number | Explicit save/cancel, inline validation, no accidental zero |
| F7 | Staff | Archive a Ticket, find it in Archive, restore it | Confirmation or undo; Archive separate from active counts |
| F8 | Staff | Switch Project, create a Project, invite a customer and remove access | Settings labelled and discoverable, errors inline |
| F9 | Staff and customer | Ask with questions: write a two-question set with examples, send; the customer answers; staff see the answers | Customer answers one question per tap, sees what was sent; staff see the choice without opening anything |
| F10 | Staff | Work a big Ticket: approve the agent's plan, answer its question, check its page, resolve | ≤6 activations, one decision at a time, the map one tap away, nothing moves by itself |

Every flow runs at desktop (1440×900) and phone (390×844); F1, F3, F5, F9 and F10 also run in Thai.

## Scoring (each flow, 1–10)

Look at the videos and screenshots, not the code. Weights:

- Task success and efficiency against the budget above: 3
- Clarity of copy, hierarchy, next action and status wording: 2
- Response and recovery (loading, empty, error, validation, undo/confirm): 2
- Phone (390px): no overflow, ≥44px targets, one surface at a time: 1.5
- Accessibility (keyboard, visible focus, labels, focus return, non-colour cues): 1
- Thai parity (translated, wraps without breaking layout): 0.5

8/10 means a first-time user finishes without hesitation and only polish
remains. A blocking bug or a broken phone layout caps a flow at 6. The overall
score per flow weights its weakest viewport most.

Write findings as `[blocker|major|minor|polish] description — file:line — suggested change`.

## With customers, Today, prices and news (30 December 2026)

All 30 cases were recorded with the nine steps of this release in. All ran through within
their budgets, with no page errors, nothing wider than the screen, and at least 44 px to
touch on a phone. The person who made the changes looked at the pictures; nobody scored the
flows again, so the scores below stay the last ones.
- Staff start in Today, which shows only what is most pressing. The recorder therefore opens the Board on a computer and the Table on a phone, and F5 the Board on both, so its numbers stay comparable.
- F8 needs 18 activations instead of 16: a person now stands with their customer, and removing them is in the menu beside the name.
- Found and changed: the box that ticks a Ticket was 32 px on a phone. A finger now has 44 px around it.

## With the customer chat (27 December 2026)

The customer side became a list and a chat, side by side on a computer. All 30 cases were
recorded on the version before and on the new one, and 16 of them on a dark screen. All
stayed within their budgets, with no page errors, nothing wider than the screen, and at
least 44 px to touch on a phone. F1 needs 2 activations instead of 3 and F2 11 instead of
13; the others are the same.

Someone who changed nothing scored both versions from pictures with neutral names. F1 to F4
and F9 were improved after the first round and scored by another one who had not seen it.
Compare these rows with each other and not with the numbers of earlier passes.

| | F1 | F2 | F3 | F4 | F5 | F6 | F7 | F8 | F9 | F10 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Round 1, before | 8.5 | 8.1 | 7.7 | 8.4 | 7.7 | 8.4 | 8.1 | 8.0 | 8.5 | 8.0 |
| Round 1, new | 8.6 | 7.6 | 6.9 | 7.5 | 7.7 | 8.4 | 8.1 | 8.0 | 8.2 | 8.0 |
| Round 2, before | 8.3 | 7.7 | 7.5 | 8.4 | | | | | 8.2 | |
| Round 2, new | 8.6 | 8.0 | 8.3 | 8.2 | | | | | 8.2 | |

F5 is a staff screen that this work does not change; both versions got 7.7 (see below).

Changed after round 1:
- F3, F4: a row in Your turn says what to do: the question in bold with "Answer", "Is it fixed?", or "Send us an update".
- F2: the button that removes a small photo no longer covers it, the first photo says "First", and one line says how to move them. The large view has one row of buttons.
- F1, F2: no notice covers the words just sent. "Sent. We'll reply here." stands under them.
- F9: on a computer, Next, Send and Done stand right under the answers.

Open:
- F3: Details hold the history, so it is two presses further away than before.
- F5: on a phone Board, the four status buttons of a row have no words, and the ring around one can be read as chosen.
- F4, F9: after the customer answered, staff still read "Waiting for customer" first and "Customer replied" beside it. This is kept on purpose.
- The Thai wording has not been read by a native speaker, and no real phone was used.

## With the LINE helper (27 December 2026)

All 30 cases were recorded with every step of the LINE helper in. All ran through on the
first attempt, within their budgets, with no page errors, nothing wider than the screen,
and at least 44 px to touch on a phone. One person looked at the pictures of F4, F5 and
F10; nobody scored the flows again, so the scores below stay the last ones. The LINE page
itself is not one of the 10 flows: its own browser tests cover it.
- Staff: a Ticket has "Set a day" beside its score and its assignee.

## Finished issues step aside (26 December 2026)

F1, F3, F4, F5, F7, F9 and F10 were recorded again, 24 cases. All ran through on the first
attempt, within their budgets, with no page errors, nothing wider than the screen, and at
least 44 px to touch on a phone. The person who made the change looked at the pictures;
nobody scored the flows again, so the scores below stay the last ones.
- F3: the customer's list shows only what is open. Issues that are fixed and checked are one closed line at its end, "Fixed (8)". When all are finished the list says "Nothing open". Search still finds them.
- F3: a finished issue has no blue dot, unless a reply on it was never read.
- F5: the Resolved lane shows the Tickets that still wait for the customer's check. The others are under "Finished". A search or a status filter shows them all in place.
- F5: a Ticket that was just resolved stays where it is until the Board is left, so Undo is at hand.

## Speed pass on the customer side (25 December 2026)

Only F1 to F4 and F9 were recorded again, 16 cases. All ran through on the first attempt,
within their budgets, with no page errors, nothing wider than the screen, and at least
44 px to touch on a phone. The layout and the number of activations did not change, so
nobody scored them again: the scores below stay the last ones. What became faster is in
[customer-speed.md](customer-speed.md).
- F4: a customer's reply stands in the thread while it is being sent. If sending fails, its words return to the box.
- F3: a photo shows a small blurred copy until it is sharp.

## Latest result (25 December 2026, fewer lines per Ticket)

All 30 cases were recorded in this version. All ran through on the first attempt, within
their budgets, with no page errors, nothing wider than the screen, and at least 44 px to
touch around every control on a phone.

Two reviewers who fixed nothing scored it, each beside the version before it and without
knowing which one was newer. The first compared the pass below with this one. F9 came out
under 8, so its staff side and the clearest other findings were changed, and the second
compared the five changed flows with what the first had seen. Compare a row only with the
row beside it: every judge is differently strict.

| | F1 | F2 | F3 | F4 | F5 | F6 | F7 | F8 | F9 | F10 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| First reviewer, before | 8.7 | 8.1 | 8.2 | 8.1 | 7.8 | 8.3 | 7.7 | 8.0 | 7.8 | 8.2 |
| First reviewer, after | 8.8 | 8.1 | 8.3 | 8.2 | 8.2 | 8.4 | 8.4 | 8.0 | 7.9 | 8.3 |
| Second reviewer, before | | 8.1 | | 8.1 | | 8.0 | 8.3 | | 7.5 | |
| Second reviewer, after | | 8.4 | | 8.6 | | 8.8 | 8.5 | | 8.2 | |

The second round recorded only eight cases: F9 on both screens and in Thai on a phone, F2, F4 and F6 on a phone, F7 on both.

What changed:
- F5: a phone Board card keeps its facts and its four marks on one line more often, because times are short ("35m", "35 นาที"). The marks are larger. The order of the lanes moved from a row of its own to the title line, and on a phone into the filter panel, so the Tickets start higher.
- F5: the Table names its orders in plain words ("Newest first" instead of "Created date · Descending"), beside the number of loaded Tickets. Sorting by status follows the workflow instead of the spelling.
- F7: an Archive row says "Kept until Jan 24, 2027" beside its number instead of on a line of its own. The minute is in the hint.
- F2: a connection lost while files upload says so, and that the issue may need sending again. After "Cancel upload" nothing promises to send it any more.
- F3, F4: a waiting issue with more to do says "1 more" instead of "+1".
- Setup: what is typed while the routing settings are being saved stays. Operations health counts stuck jobs in its first line.
- F9: a sent set says how many questions it has, and Remind and Withdraw have words. The question editor says once what its star and its page mean.
- F4, F9: "Customer replied" stands above the status, which stays "Waiting for customer" until somebody resumes work.
- F2: after sending, the line with the files says how many notes went along.
- F6: while a form is open its Save is the only filled button. The question before typed text is lost offers "Keep editing" instead of "Cancel".
- F7: an archived Ticket says first when it was archived, then the status it had.
- F5: when a Ticket arrives, the rows that make room cover each other instead of mixing their texts. A browser test lets four arrive at once.
- Everywhere: times are written one way, "7:05 PM" in English and "07:05" in Thai. In Thai the step "Acknowledge" has one word, "รับเรื่อง", and the note history reads in Thai word order.

## Pass before that (25 December 2026, faster lists and calmer screens)

All 30 cases were recorded again after this pass. All ran through on the first attempt,
within their budgets, with no page errors, nothing wider than the screen, and at least
44 px to touch around every control on a phone. The person who made the changes looked at
the pictures; nobody scored the flows again, so the numbers further below stay the last ones.

The number of activations per flow is unchanged.
- F5: a list draws only the Tickets that changed. With 80 to 100 Tickets loaded and the processor slowed down four times, a key typed in the search takes about 20 ms instead of 30 to 105, a Board move 144 instead of 288 on a desktop and 42 instead of 81 on a phone, and opening a Ticket from the phone queue 54 instead of 165.
- F5: a Ticket that was just dropped can be picked up again at once. Before, its gliding copy lay over the handle.
- F5, F6: Undo stands at the end of the line with the status and the assignee, so nothing below it moves when it comes and goes.
- F6: the history shows "New → Acknowledged" with the time on the same line. The lines about "up to 30 initially" are gone.
- F7: the question before archiving, the notices and the Archive rows no longer repeat what stands beside them.
- F1, F2: "Options" and "Discard draft" share a line, and the question before discarding lists what goes.
- F2: the brush means drawing on a picture and the pencil means renaming a file, in the list and in the viewer.
- F8: a new Project needs a name and a key; one short line shows the first Ticket number.

## Earlier pass (25 December 2026, smaller buttons and fewer words)

After the plain look (one background, thin lines instead of cards) and the smaller
buttons, all 30 cases were recorded again. All ran through on the first attempt, within
their budgets, with no page errors, nothing wider than the screen, and at least 44 px to
touch around every control on a phone.

The person who made the changes looked through the phone screens of all ten flows and
found no flow worse than in the pass below. These are not new independent scores, so the
numbers below stay the last ones.

The number of activations per flow is unchanged. What got shorter is what people read and scroll:
- Buttons are 36 px high on a phone and 28 px with a mouse, round, and as wide as their words in English and Thai.
- F1, F3, F4: a three-part bar shows where an issue stands. An empty list shows the three steps as pictures.
- F5: about eight Tickets fit on the phone Board where four did. The four moves stand on each Ticket as status marks.
- F7: an archived Ticket says until when it is kept in one short line.
- F8: three pictures explain an invitation, and the new link goes to LINE, WhatsApp or email directly.
- F4: Yes and No stand beside the question on larger screens.
- F10: the plan's button is as wide as its words.

## Last scored pass (25 December 2026)

All ten flows were recorded, scored, improved and recorded again. The screens outside
the flows were checked too: sign-in, invitations, first screens and empty lists, search
and filters, Board, Table, Focus and Archive, routing, Operations health, LINE, T3,
Ticket keys, the shop, Ticket pages and sharing. All 30 cases ran through on the first
attempt and stayed within their budgets, with no page errors and nothing wider than the
screen.

One reviewer who fixed nothing scored both sets of recordings, so compare these two rows
with each other and not with the numbers of earlier passes, which had other judges.

| | F1 | F2 | F3 | F4 | F5 | F6 | F7 | F8 | F9 | F10 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| Before | 8.7 | 8.0 | 8.3 | 8.6 | 8.5 | 8.6 | 8.1 | 7.9 | 8.0 | 8.7 |
| After | 9.1 | 8.7 | 8.8 | 8.9 | 8.8 | 8.8 | 8.6 | 8.7 | 8.5 | 9.0 |

Changed in this pass:
- Everywhere: only what does something is filled. Chosen tabs and answers are bold with a line, and states are plain with a small colored mark. A browser test checks this. Notices stand at the bottom center, one per Ticket, and name the new status.
- F1, F2: a send that waits for the connection says so. After a failed upload the form can be used again. Back closes the form and keeps the draft, which a strip beside the list continues. "Add note" comes first among the photo tools, and one line says where to tap.
- F3: each waiting issue is named once, with the day the answer is needed in words.
- F4: on a phone, "Send now" stands beside the countdown, so the reply does not move.
- F5: the queue keeps its place, tells about new Tickets, and an empty list offers a way out. The five Board lanes stand side by side, and titles have the room in the Table.
- F6: other people's changes no longer cause a false conflict, and a score that is not saved is not lost without a question.
- F7: the Archive has "Back to Tickets" on every screen size.
- F8: making a Project, an invitation and a Team change says what happens next. A bad or expired link offers a way on.
- F9: the preview shows the question the way the customer sees it.
- F10: on a phone, "Looks good" and "Send back" are in sight below the page.
- Setup: routing explains what it needs and asks before it drops changes. Operations health starts with what needs attention. The LINE pages are in Thai too.

Kept on purpose:
- F2: on a phone, the photo stays ready for the next note after "Save note", with "Done" beside it.
- F4: a Ticket stays in "Waiting" after the customer answers, until staff resume work. The list says "Customer replied".

Open polish items:
- F1: on a desktop, a notice can cover a list button or the middle of the Board for a few seconds.
- F3: a customer's own change reads "The text was changed" in the history, not "You changed the text". This needs a change on the server.
- F4: on a phone, a waiting Ticket with files puts its last count on a second line.
- F8: customers join through single-use invitation links; there is no direct add by email.
- F9: staff write the set by hand or paste JSON; there are no saved sets to start from.
- F2: on a phone, the pencil, the brush and the paste button beside a photo have no words.
- F5: the four moves on a phone Board row are marks without words; the lanes above name the same marks.
- F9: after an issue is answered, "Next" does not say what comes next.
- The Thai wording has not been read by a native speaker, and no real phone keyboard or screen reader was used.
