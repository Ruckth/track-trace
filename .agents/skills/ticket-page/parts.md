# Parts that show a person what to do

| The reader asks | Part | Stands in |
| --- | --- | --- |
| Who has to do what now, and what stops us from opening? | `tasks` | Plan, Result |
| What do I do in this case? | `help` | Plan, Guide |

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
- A task says what to do, not a topic: "Paste the key", not "Connection". 2 to 20 of them, in order.
- `doneWhen` is something a person can see. `who` is a person or a role.
- A `gate` is a point where somebody says yes, at most 3. Nobody decided yet? Write `{ "idea": "…" }`. Never
  write an answer nobody gave. `open: true` only after somebody said yes.
- `say` is a message ready to send, at most 400 characters. Write it as that person should read it.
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
- `open` is a question nobody has answered. Do not guess the answer: name who can give it.
