# Parts that show a person what to do

| The reader asks | Part | Stands in |
| --- | --- | --- |
| Who has to do what now, and what stops us from opening? | `tasks` | Plan, Result |
| What do I do in this case? | `help` | Plan, Guide |
| Does it look the same in both systems? | `pairs` | Plan, Guide, Result |
| Does every amount agree? | `match` | Result, Check, Plan |

## What is left: `tasks`

```json
{ "type": "tasks", "heading": "Before we open", "items": [
  { "id": "release", "title": "Release it", "done": true },
  { "id": "key", "title": "Paste the key", "who": ["The shop"], "doneWhen": "You see the name of the company",
    "say": { "to": "The shop", "text": "Hello,\nplease paste the key in Settings." } },
  { "id": "setup", "title": "Finish the settings", "who": ["The shop", "Beam"], "after": ["key"], "sub": [
    { "what": "Give every item a kind", "done": 45, "of": 120, "note": "Can start before the key" },
    { "what": "Fill in the tax number", "done": false }] },
  { "gate": "Open it for the shop", "decides": { "idea": "The accountant" },
    "stop": "One total is wrong", "back": "Close the menu and type by hand, as before" },
  { "id": "first", "title": "Send the first day", "who": ["Accountant"], "doneWhen": "Both sides agree" }] }
```

- Write only what is true today: `done`, and in `after` what must be finished first. The page counts what
  can start now, what waits, and what is left. Never write that in words.
- A `sub` with `done` and `of` gets "75 left of 120" behind it, so `what` is an action: "Give every item a kind".
- Everything after a `gate` waits for it. No `after` needed.
- A task says what to do, not a topic: "Paste the key", not "Connection". 2 to 20 of them, in order.
- `doneWhen` is something a person can see. `who` is a person or a role.
- A `gate` is a point where somebody says yes, at most 3. Nobody decided yet? Write `{ "idea": "…" }`. Never
  write an answer nobody gave. `open: true` only after somebody said yes.
- `say` is a message ready to send, at most 400 characters. Write it as that person should read it. It stands
  behind the share button of the task (LINE, WhatsApp, Email, Copy, More) once the task can start, so never
  name an app in it or in `title`.
- The Ticket has a plan in `./ticket steps`? Write `"step": "receipt"` or `"receipt.test"` on a task or a `sub`
  instead of `done`, and check with `./ticket page check … --ticket POS-0042`. Publishing fills it in again.
- `needs` and `tasks` never stand on one page. `needs` is for one to three simple things.

## If this happens: `help`

One case, one question, in the words of the person who has it.

```json
{ "ask": "Paid in two ways", "icon": "wallet", "answer": "Type it in by hand", "tested": false,
  "steps": ["Make the document", "Come back and press **Done**"],
  "look": { "picture": "todo.png", "spot": [90, 60, 5, 5] },
  "open": { "ask": "Who types it in?", "who": "The shop" } }
```

- `answer` is the short result, `steps` (up to 4) the way there, `look` the one place to press. On the app:
  `"look": { "open": "scene:home", "tap": ["button:New issue"], "target": "field:Details" }`, and the page
  needs `"screen": { "as": "customer", "device": "phone" }`.
- `tested` is `true` only when somebody did it and saw it work. Write `false` when nobody did.
- `open` is a question nobody has answered. Name who can give it. Nobody knows what to do at all? Write only
  `ask` and `open`, and leave `answer` out. Never make one up.

## Two sides: `pairs`

```json
{ "type": "pairs", "sides": ["Our app", "The books"], "cases": [
  { "name": "Paid", "tested": true, "result": "One receipt is one document", "sent": "Items, price", "kept": "Names",
    "facts": [
      { "label": "Total", "here": { "picture": "receipt.png", "target": "text:10,755.00" },
        "there": { "picture": "document.png", "target": "text:10,755.00" } },
      { "label": "Money", "here": { "picture": "receipt.png", "target": "text:Transfer" },
        "there": { "picture": "document.png", "spot": [18.8, 86.3, 12, 2.9], "shows": "Savings" } }] }] }
```

- `here` and `there` are places like the `look` of `help`: your own picture, or our app with `open` and `target`.
  With `spot`, and on our app for `field:`, `switch:`, `check:`, `radio:`, `menu:` and `image:`, also write `shows`:
  exactly the words in that place. One side has nothing? `{ "none": "No document yet" }`.
- Never write whether they agree. The page compares what both sides show and draws `=`, `≠`, `→` or `…`.
- `tested` is `true` only when somebody saw both screens for this case. `sent` and `kept` may be left out.
- The same word is there more than once, such as an amount? Use `spot` with `shows` for the one you mean.
- One case is one situation: paid, held back, cancelled. Up to 6, each with 1 to 5 facts.
- Use sample data on the pictures. A real person's name on one side is on the page too.

## Every amount: `match`

Two CSV exports next to the content file, joined by the column both have. The command reads them; you never
write an amount or a total.

```json
{ "type": "match", "sides": ["Our app", "The books"],
  "here": { "file": "receipts.csv", "key": "Receipt no", "amount": "Total", "note": "Paid by", "skip": { "State": ["Cancelled"] } },
  "there": { "file": "documents.csv", "key": "Reference", "amount": "Total", "name": "Document no" },
  "fix": { "amount": "Open the document and correct it", "missing": "Look in To do", "twice": "Cancel one of them" } }
```

- Look at the first lines of both files to copy the column names. Name only `key`, `amount`, and one `name` and
  `note` when they help. Never name a column with people: no other column leaves this computer.
- `skip` drops rows that do not count, such as cancelled ones. The page says how many. Skip the same on both sides.
- `fix.missing` stands on every row that only one side has, so write it for both sides: "Look on the other side".
- One number has several lines? `"sum": true` adds them. An `.xlsx` file must be saved as CSV first.
- `check` warns when a line has no number: it stands on the page as only on that side. Is it no document? `skip` it.
- `page check` prints `match  6 of 7, ฿450.00 apart`. Say so to the person who asked, also when it is not good news.
