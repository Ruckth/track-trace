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
2. Start the app on this worktree's local backend with an empty upload token:
   `UPLOADTHING_TOKEN= pnpm dev`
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
- `AUDIT_OUTPUT=<dir>` writes somewhere else.
- `AUDIT_HOLD_MS=<ms>` changes the pause between steps (default 600).
- `AUDIT_TIMEOUT_MS=<ms>` changes how long one step may take (default 10000).

## The 10 flows

| ID | Role | Flow | Success means |
|---|---|---|---|
| F1 | Customer | Send a text-only Ticket: New Ticket → title + description → submit → the new Ticket opens with its number | ≤3 activations, Project visible, clear confirmation |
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

## Latest result (23 December 2026)

Recorded after the fixes below. All 30 cases ran through on the first attempt and
stayed within their budgets, with no page errors and nothing wider than the screen.
The new size check found two phone buttons that were too small: the note number inside
a description, and the × that removes a part of a plan. Both react to 44×44 px now, and
those cases were recorded again.

| F1 | F2 | F3 | F4 | F5 | F6 | F7 | F8 | F9 | F10 |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 9.5 | 9.0 | 9.4 | 9.4 | 9.4 | 9.3 | 8.8 | 8.6 | 9.0 | 9.2 |

Changed in this pass:
- F3: issues nobody has started are under **Sent**, apart from **We're on it**.
- F4: "Question sent. This Ticket is waiting for the customer." goes away when the answer arrives.
- F5: the Thai status tabs fit on one line. On a phone, "Customer replied", steps and tags have their own line in the list.
- F6: the old description is hidden while the text is edited.
- F7: the Thai button for archiving is a verb, and no longer the name of the Archive list. An archived Ticket says in plain words when it may be deleted.
- F10: "Later" stays on the line of the answers on a small phone.

Kept on purpose:
- F2: on a phone, the photo stays ready for the next note after "Save note", with "Done" beside it.
- F4: a Ticket stays in "Waiting" after the customer answers, until staff resume work. The list says "Customer replied".

Open polish items:
- F4: on a phone, a waiting Ticket with files puts its last count on a second line.
- F8: customers join through single-use invitation links; there is no direct add by email.
- F9: staff write the set by hand or paste JSON; there are no saved sets to start from.
- Thai wording for steps has not been read by a native speaker.
