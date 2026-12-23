# User-flow audit

A repeatable check that the 9 core Ticket flows stay easy for a first-time user.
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

- `AUDIT_CASES=F1,F3` or `AUDIT_CASES=F1-phone-th,F5-desktop-en` runs a subset.
- `AUDIT_OUTPUT=<dir>` writes somewhere else.
- `AUDIT_HOLD_MS=<ms>` changes the pause between steps (default 600).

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

Recorded after the compact pass over the customer and staff screens. 22 of 24 cases
ran through at once. Both F4 cases stopped at the last step because the recorder
looked for the "Reply sent" chip, which is gone from the customer's list; with
that check updated both ran through. F2 and F4 on the phone were recorded once
more after the New issue form got shorter.

| F1 | F2 | F3 | F4 | F5 | F6 | F7 | F8 | F9 | F10 |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 9.5 | 9.0 | 9.3 | 9.4 | 9.1 | 9.1 | 8.7 | 8.5 | 9.0 | 9.0 |

Recorded again the same day after **Connect an agent** joined the staff menu: all
30 cases ran through and the screens in these flows are the same, so the scores stand.

Recorded once more after the Undo pass ([undo.md](../undo.md)): all 30 cases ran through.
Three scores moved: F4 9.3, because a staff reply now waits five seconds and can be
stopped; F5 9.3, because Undo stays beside the Ticket's status after the notice is gone;
F8 8.6, because an invitation link can carry a name and revoking it asks first.

Changes since 22 December:
- F1: sending opens the new issue; there is no "sent" screen or separate Preview.
- F2: one file count instead of three. The form with three photos fits a phone screen.
- F3: an open issue has a single bar on phones, and Archive is one tap.
- F4: the customer's reply box is one row: files, link, words, send.
- F5: a Ticket opens without empty boxes, and one menu choice hands it over.
- F9: the staff Ticket shows the answers as one line per question.
- F10 is new: six activations from the list to Resolved, in both languages.

Open polish items:
- F5: the Thai "in progress" label takes two lines in the phone status tabs, so that bar is slightly taller than in English.
- F5: on a phone, a list row with "Customer replied" and files puts its facts on up to four short lines beside the action.
- F6: while the text is edited, the old description still shows below the editor.
- F8: customers join through single-use invitation links; there is no direct add by email.
- F9: staff write the set by hand or paste JSON; there are no saved sets to start from.
- F10: on a small phone "Later" may take a line of its own.
- Thai wording for steps has not been read by a native speaker.
