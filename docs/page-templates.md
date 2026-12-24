# Page templates

A template page explains work with real pictures. You write one JSON content file;
the drawing code makes the page: layout, motion, dark mode, print and accessibility
are already there. Do not write HTML, styles or scripts for it. Only the live design of a
Plan is a small HTML file of your own.

| Template | Use it for | Needs |
| --- | --- | --- |
| `guide` | How to do something, step by step. Always in Thai, with English beside it when you want | `steps` |
| `plan` | What will be built: a design to try, choices, how it works, what it costs | `design` or `flow` |
| `result` | What changed after work is done | `checks`, and `steps` or `compare` |
| `check` | What is wrong on some screens, and what is left after the fixes | `heat` and `checks` |

## Make one

```bash
./ticket page new result ./my-result          # an example to change
./ticket page check ./my-result/result.json   # every mistake at once, then the drawn page
./ticket page publish POS-0007 ./my-result/result.json
```

The first two commands work on this computer only and send nothing. `page check`:

1. lists every mistake in the file at once,
2. takes the pictures the file asks for on the app that runs here (`pnpm dev`) and measures
   every place, see [Pictures from the app](#pictures-from-the-app),
3. draws the page the server will draw, and plays it once in a locked frame on a phone size,
4. makes one sheet with every move and its mark: `.look/sheet.jpg`. For a design it plays every
   way and every choice, and puts all screens on `.look/design.jpg`. `tasks`, `help` and `match`
   stand on `.look/words.jpg` as on a phone, with everything open.

Everything it makes goes to `.look/` next to your file. Your own files never change. Agents
read the short version, [`.agents/skills/ticket-page`](../.agents/skills/ticket-page/SKILL.md).

A mistake names its place and the closest right word (`PAGE_CONTENT_INVALID`, exit 3):

```
parts[0].sections[0].items[2].moves[0].spot: goes past the right edge (97 + 8 > 100)
parts[0].sections[0].items[0].moves[0].act: "swich" is not a known action. Did you mean "switch"?
```

After `page publish` the page is on the Ticket, under **Pages**, for staff only. The answer
has `appUrl`, the address that opens it in the app. A person looks at it and presses
**Share**, or asks you to run [`page share`](ticket-cli.md#template-pages). Published pages do not change: to
correct one, publish again and remove the old one. More in
[ticket-cli.md](ticket-cli.md#template-pages).

## The content file

```json
{ "template": "result", "version": 1,
  "title": "Deposits when booking", "summary": "Customers pay a deposit on their phone.",
  "date": "2026-12-23",
  "status": [{ "label": "Merged", "done": true }, { "label": "Live", "done": false }],
  "parts": [ … ] }
```

- Text is a string, or `{ "th": "…", "en": "…" }`. As soon as one text has both
  languages, every translated text needs both. Names and numbers may stay plain.
- `**bold**` and `` `code` `` are the only marks. Everything else is shown as it is.
- Pictures are paths next to the JSON file: PNG, JPEG, WebP or AVIF. The command makes
  them small. A phone picture may be up to 1080 × 2400 pixels, a wide one 1920 × 1200.

| Part | Fields |
| --- | --- |
| `steps` | `sections: [{ id?, name?, items: [step] }]` |
| `start` | `items: [{ label, more?, icon, section }]`, up to three shortcuts to a section `id` |
| `states` | `items: [{ name, means, colour, icon }]`, what each status in the app means |
| `help` | `items: [{ ask, answer, icon?, tested?, steps?, look?, open?, section? }]`: see [If this happens](#if-this-happens) |
| `pairs` | `sides`, `cases`: see [Two sides](#two-sides) |
| `match` | `sides`, `here`, `there`, `fix?`: see [Every amount](#every-amount) |
| `heat` | `places`, `kinds`, `items` and `note?`: see [What is wrong](#what-is-wrong-the-table-of-a-check) |
| `compare` | `items: [{ before: { picture, text }, after: { picture, text } }]` |
| `numbers` | `items: [{ label, now, to, unit, note? }]` |
| `checks` | `checked: [text]`, `notChecked: [text]`. `notChecked` is never empty: say what nobody looked at |
| `needs` | `items: [{ what, why? }]`, what a person still has to do |
| `tasks` | `items: [task or gate]`: see [What is left](#what-is-left). Never together with `needs` |
| `links` | `items: [{ label, url }]`, `https://` only |

Every part may have a `heading`, and each part can be there once.

A step is `{ do, moves, where?, more?, result?, alt? }`. Up to four moves:

| Field | Meaning |
| --- | --- |
| `picture` | Left out: the picture of the move before |
| `spot` | The frame around the place: `[left, top, width, height]` in percent of the picture |
| `act` | What the person does. Left out: they only look |
| `on` | The exact place that changes: the typed text, the switch, the box, the number, the photo |
| `from` | Only for `pick`: the choice before |
| `say` | A short label, at most 24 characters |

| `act` | What the reader sees | `on` | `from` |
| --- | --- | --- | --- |
| – | The camera moves there | – | – |
| `tap` | A finger on a phone picture, a mouse arrow on a wide one | – | – |
| `type` | Letters come one by one | must | – |
| `switch` | The knob slides | must | – |
| `check` | The tick appears | must | – |
| `pick` | The frame slides from the old choice to the new one | – | optional |
| `copy` | The number is selected and lifts | must | – |
| `attach` | The photo drops into its place | must | – |
| `scan` | A line goes over the code | optional | – |

**Take the picture after the action**: the text is typed, the box is ticked. The page
covers that place and then shows it, so the end is always the true picture.

## Pictures from the app

Instead of `picture`, `spot`, `on` and `from`, a move can name the thing on the screen:

```json
"screen": { "as": "customer", "device": "phone", "lang": "th" },
…
{ "open": "scene:home", "do": "กด **แจ้งปัญหา**", "moves": [{ "act": "tap", "target": "button:แจ้งปัญหา" }] }
```

| Field | Meaning |
| --- | --- |
| `screen` | Who is signed in, `phone` (390 × 844) or `computer` (1280 × 800), and the language |
| `open` on a step | Only when it starts on another screen: an address, or `scene:` and a prepared screen |
| `target` | A kind and the exact name: `button:`, `field:`, `switch:`, `check:`, `radio:`, `tab:`, `link:`, `menu:`, `image:`, `text:` |
| `in` | The part to look in, when the name is there twice |
| `value`, `file` | What to type, which photo to add |

- **It never guesses.** No match stops with the closest names and everything on the screen. Two
  matches ask for `in`. It also stops when something covers the thing.
- A name is what a screen reader says, or the words people see. `./ticket page names <address>`
  lists the names of a screen, ready to copy, and prefers the words people see.
- A prepared screen starts clean again when an earlier run changed it.
- What was taken stays in `.look/`. Changed words take nothing again. A changed `open`,
  `target`, `value`, `file` or `in` takes that screen again, from its `open` on.
- `publish` sends the file with every measured place, so the server needs no browser. `target`
  and `open` stay in the saved source. They are never in the page a reader gets.
- On an own picture, `"target": "text:…"` finds a word with the text recognition of macOS.
  Nothing leaves the computer.
- A phone number or an email address on the screen gives a warning.

### When the app changes

`--retake` on `page check` or `page publish` opens every screen again. Where a reader would see no
difference, the old picture stays, so the page changes only where the app did. The command names
those steps. Times, dates and Ticket numbers are other ones each time and do not count. The picture
of a problem of a Check is a record and is never taken again.

`page publish --replace <page>` puts the result under the same link; `page get` brings a published
page back into a folder, ready for that. See [ticket-cli.md](ticket-cli.md#template-pages). A photo
that a step only attached on a screen is not part of the page, so `page get` names it as missing.
The pictures are fine without it until that screen is taken again.

### In two languages

A page in Thai and English without `lang` in `screen` is taken once per language. `target`, `in`
and `value` can be `{ "th": …, "en": … }`. The reader's switch changes words and pictures together.

### Another project

Put `page-stage.mjs` in its main folder. Only `127.0.0.1` and `localhost` are allowed, and
everything else on the network is blocked. Passwords belong in environment variables.

```js
export default {
  address: "http://127.0.0.1:3000",
  start: "pnpm dev",
  people: { owner: async context => { /* sign in, before the first page opens */ } },
  scenes: { "empty-cart": async ({ language }) => "/cart" },
};
```

Track Trace's own one is `scripts/pages/stage.ts`. The flow recorder (`pnpm ux:audit`) uses
the same sign-in, sample Tickets and photos. Prepared screens are in the Project `SHOP`,
which only exists on the disposable backend.

Use sample data in pictures. Never show a real customer, phone number or account.

Limits are in `shared/page-templates/limits.ts`. They are short on purpose.

## What is left

`tasks` stands in a Plan and in a Result: 2 to 20 tasks, and up to three gates where somebody says yes.
The page counts what can start now, what waits and what is left; nobody writes that.

| A task | Meaning |
| --- | --- |
| `id`, `title` | A short name for `after`, and what to do |
| `who`, `doneWhen` | One to three people or roles, and how anybody can see that it is finished |
| `done`, `after` | `true` when it is finished, and the `id` of what must be finished first |
| `sub` | Up to six small parts: `what`, `done` (yes or no, or a number with `of`), `note?` |
| `step` | Instead of `done`: a part, a kind or one step of `./ticket steps`, such as `receipt` or `receipt.test` |
| `say` | A message ready to send: `to`, and `text` with line breaks |

| A gate | Meaning |
| --- | --- |
| `gate` | What a person says yes to |
| `decides`, `stop`, `back` | Who says yes, when we stop, how we go back. Text, or `{ "idea": "…" }` when nobody decided yet |
| `open` | `true` once somebody said yes. Refused while a task before it is left or an answer is only an idea |

`step` also works on a small part; with several steps it fills `done` and `of`. `page publish` reads the steps of its
Ticket, and `page check --ticket POS-0042` does the same without sending anything. A skipped step does not
count, and one that waits for a check is not done. Your file never changes, so the next publish is up to date.

A task with a message has one share button. It opens a sheet with the message and the apps it can go to:
LINE, WhatsApp, Email, Copy, and More for the phone's own list. Opening the picker keeps the message on the device.
Choosing LINE or WhatsApp gives that service the text before the person picks a chat and sends it. An app shows only where it works: LINE's address for
a text works on phones only, and More needs a browser that can share. The app's locked frame allows that
with `PAGE_ALLOW`; it refuses the browser's new way to copy, so the page uses the old one. Without a script
and on paper the message stands in the task. The addresses are in `client/apps.ts`, and the staff window
**Share** offers the same apps only after staff choose **Anyone with the link**.
Customer-only pages still require sign-in. Copying always takes an explicit press. A page gives nobody a right: a person cannot tick a task on it.

## If this happens

`help` stands in a Guide and in a Plan. One question is open at a time: under the question on a phone,
beside the list on a computer.

```json
{ "type": "help", "items": [{ "ask": "Paid in two ways", "icon": "wallet",
  "answer": "Type it in by hand", "tested": false,
  "steps": ["Make the document", "Come back and press **Done**"],
  "look": { "picture": "todo.png", "target": "text:Done" },
  "open": { "ask": "Who types it in?", "who": "The shop" } }] }
```

| Field | Meaning |
| --- | --- |
| `steps` | What to do, in order, up to four |
| `look` | One place on a screen: your own `picture`, or `open` and `target` on the app, as in a Check |
| `tested` | `true` says "Tested", `false` says "Not tried yet". Left out: the page says nothing about it |
| `open` | A question nobody can answer yet, and who should. Nobody knows what to do at all: leave `answer` out |
| `section` | Only in a Guide: "Show me how" jumps to that section |

## Two sides

`pairs` stands in a Guide, a Plan and a Result: the same fact in two systems, with the place marked on
both pictures. Up to six cases with up to five facts each.

| Field | Meaning |
| --- | --- |
| `sides` | The names of the two systems |
| `cases` | `name`, `tested`, `facts`, `result`, and `sent?` and `kept?`: what goes over and what stays |
| `facts` | `label`, `here` and `there` |
| `here`, `there` | A place, written as the `look` of a question, or `{ "none": "No document yet" }` |
| `shows` | The words that stand there. Left out: the name in `target`, but only of a `text:`, `button:`, `link:` or `tab:`. A field, a switch and the others need it |

The sign between them is worked out: `=` for the same words or the same number, `≠` in red for two numbers
that differ, `→` for other words, `…` when one side has nothing. With two languages, the one that differs decides. A case is `tested` only when somebody
looked at both sides; a tested case with `≠` gives a warning. Another system is not our app, so its
pictures are your own files.

## Every amount

`match` stands in a Result, a Check and a Plan: two exports, joined by a column both have. Nobody types an
amount. `page check` reads the two CSV files next to the content file and prints `match  6 of 7, ฿450.00 apart`.

| Field of `here` and `there` | Meaning |
| --- | --- |
| `file` | A CSV file, up to 5 MB and 50,000 rows. UTF-8, Excel's UTF-16 or the old Thai encoding; comma, semicolon or tab |
| `key`, `amount` | The column both files share, and the amount in baht |
| `name`, `note` | One more column each to show: the number in the other system, the way of paying |
| `skip` | Rows that do not count, for example `{ "State": ["Cancelled"] }`. The page says how many |
| `sum` | `true` when one number has several lines in the file |

`fix` says what to do when an `amount` differs, one side is `missing`, or a number is there `twice`.

- **Only the named columns are read.** Names and phone numbers in other columns reach neither the page nor
  the server nor the output. Never name a column with people.
- A wrong column, a broken number or more than half without a partner stops the command. So does a line that
  was cut in the wrong place: more cells than the head, a lost quote, or `1.500`, which can be 1.50 or 1,500.
- A line with an amount but without a number stands on the page as only on that side. A line that says "Total"
  and adds up the lines above it is left out, and the command says so.
- Up to 500 rows that agree are listed. Above that, only their number and total stay. At most 200 wrong rows.
- The command adds `read` to the copy it sends; your file stays as it is. The server checks each row and counts
  again. A page that was fetched back has no CSV files: then the old rows are used, and a warning names their date.

## What is wrong: the table of a Check

A row is a screen, a column is a kind of problem. A cell shows its worst problem by name, with one,
two or three small bars for its level. Pressing it shows the screen with the place marked. **After fixes** shows what is left.

```json
{ "type": "heat", "note": "Fixes are in pull request #12.",
  "places": [{ "id": "queue", "name": "Queue", "who": "Staff", "screen": { "as": "staff", "device": "computer" } }],
  "kinds": [{ "id": "read", "name": "Easy to read" }],
  "items": [{ "place": "queue", "kind": "read", "level": "serious", "status": "fixed",
    "label": "Price cut off", "problem": "The last digits are missing.", "fix": "The whole price fits.",
    "before": { "picture": "queue-before.png", "spot": [60, 20, 18, 6] },
    "after": { "open": "/staff", "tap": ["button:Filters"], "target": "text:฿1,200" } }] }
```

| Field | Meaning |
| --- | --- |
| `level` | `serious`, `medium` or `small` |
| `status` | `fixed`, `half` (some of it) or `planned`. `fixed` and `half` need `after` |
| `before`, `after` | Your own `picture` with a `spot`, or `open` and `target` on the app. `tap` presses things first |
| `screen` on a place | Only when somebody else, or another device, looks at that screen |

- The page counts and sorts: worst screen first, worst problem first. `half` still counts as left.
- A cell without a problem says OK. Only list a kind of problem when you looked for it on every screen.
- While nothing is fixed, the page has one moment and shows the plan under each problem.
- The picture of a problem is a record. It is taken once and stays in `.look/`, also after the
  fix. When it is taken new and the problem is not `planned` any more, the command warns.

## The live design of a Plan

`design.html` stands next to `plan.json`. [plan.md](../.agents/skills/ticket-page/plan.md) has the
fields and what the file can use. `./ticket page grab <screen> --out <folder> --name <id>` copies a
real screen into it: only styles that matter, pictures made small, a `data-a` name on everything
that can be pressed, at most 64 KB together. It tells how many points look different from the app.

- The page puts the code in front of every step in the same state: `START` of the design, then every
  `set` of the way so far. So a step looks the same from both sides.
- The design runs in a frame inside the page with `sandbox="allow-scripts"`: no address of its own,
  no storage, no network. It gets the state and says what the person did. The page listens only to its
  own two frames, and all they can do is show another step. A design from another agent can
  therefore show wrong things, but not read or send anything.
- The kind of motion comes from the element (`design/helper.ts`), so a field is typed into and a
  switch slides. Nobody chooses a motion in the JSON file.
- Choices and switches of a page stay in the page. They are sent nowhere.
- Prices are counted by `client/sums.ts`, on the server and in the page, in satang. The last payment
  takes what rounding leaves. A page with a price warns before anybody with the link can open it.
- What was sent is kept in the page's source, with the design, so the page can be drawn again.

## The page and the app

A page runs in a locked frame and cannot store anything. `shared/page-messages.ts` has every
message between the two:

- The page says which step and language it shows. The app keeps that on the device, for the last
  30 pages, and gives it back next time as `#step=4&language=th&theme=light`. Nobody but the
  page reads what stands behind `#`.
- The app passes its own light or dark theme, because it can differ from the phone's.
- When a picture fails, **Tap to try again** asks the app for more time on the address first.
- `?page=<id>&step=4` in an address of the app opens a page at a step.
- A plan does not ask by itself inside the app. The app asks the
  [questions](customer-questions.md#the-questions-of-a-plan) and tells the page what is chosen, which
  question is on the screen, and whether only the design has room. The page says when it is ready.
- **Print** on a guide loads every picture first. Paper shows all steps, white, in one language.

## Changing the drawing code

| File | Job |
| --- | --- |
| `shared/page-templates/parse.ts`, `checker.ts`, `limits.ts` | What a content file may say, and the message for each mistake |
| `shared/page-templates/html.ts` | The only way to make HTML. It escapes everything |
| `shared/page-templates/heat.ts`, `tasks.ts`, `pairs.ts`, `match.ts` | The order and the count of problems, what is left, the sign between two sides, and the count of a match |
| `shared/page-templates/looks.ts` | Where each part keeps its places on a screen |
| `shared/page-templates/render.ts`, `parts/`, `draw.ts` | One HTML text from a page and its pictures |
| `shared/page-templates/client/`, `style/` | Motion and styles. Each page carries only what its parts use |
| `shared/node/template-picture.ts` | Size, format and background colours of a picture |
| `scripts/ticket/page-template.ts` | The commands |
| `scripts/pages/screen.ts`, `take.ts` | Finds a thing, does the action, takes the picture and measures it |
| `scripts/pages/stage.ts`, `stage-file.ts` | Opens Track Trace's screens, or another project's |
| `scripts/pages/sheet.ts`, `play.ts`, `play-design.ts` | The sheets, and the check that the page and its design play |
| `scripts/pages/match.ts` | Reads the two CSV files of a match |
| `scripts/pages/grab.ts`, `copy-screen.ts` | A real screen as the start of a design |
| `shared/page-templates/design/` | What every design file gets: helper and styles |
| `convex/page_drawing.ts` | The same drawing on the server, when a page is published |
| `src/features/pages/page-viewer.tsx` | The page inside the app |

**Pages stay calm.** Only a button that does something, and a switch, has a filled background. Boxes,
tables and what is chosen get a thin line. Colour stays in small marks: an icon, a number, the bars of a
level, a line up to 8 px. Coloured boxes turn muddy in the dark look. `expectPlain` in
`tests/browser/plain.ts` measures every page in both looks and names each filled box; call it for a new part.
Pictures and the design of a Plan are not part of this rule.

After a change in `client/`, `style/`, `design/` or `icon-names.ts` run `pnpm pages:build` and commit
the `*.generated.ts` files; a test fails when they are old. The words are in the HTML
itself, so a page also works on paper and without its script. The oldest phones are iOS 16.4
and Chrome 111: write colour pairs as `light-dark()` in a `:root` rule only, the build
turns them into a rule those phones know.

```bash
pnpm test:one tests/page_templates.test.ts
pnpm test:browser --grep "template page"      # Chromium, Firefox and WebKit
pnpm test:browser --grep "page tools"         # taking pictures
```

## Tried with fresh agents

Before a change to the command or the skill is merged, an agent that knows nothing about it gets one
of these tasks and only the skill. Compare with the last numbers. 24 December 2026, one run each:

| Task | Calls (goal) | Runs of `check` | Time | Result |
| --- | --- | --- | --- | --- |
| Result from two pictures | 7 (5) | 1 | 37 s | Right |
| Guide with 5 steps, Thai | 8 (6) | 2 | 114 s | Every mark on its control |
| Check with 6 problems | 9 (6) | 2 | 106 s | Totals and marks right |
| Plan from a real screen, first try | 21 (no goal) | 5 | 205 s | Plays through |
| Plan from a real screen, after the help was clearer | 14 (no goal) | 3 | 168 s | Plays through |
| Plan of what is left, Thai: `tasks`, `help` | 11 (no goal) | 3 | 115 s | Right; one answer made up, because `help` asked for one |
| Result with `pairs` and `match`, Thai | 10 (no goal) | 1 | 92 s | Both differences of the exports found and told |

In both of the last two the agent wrote its own script to see the page. Now `check` makes `words.jpg`, and
`help` takes a question without an answer. They ran while the computer had other work.

All finished without help and without a capture script. The goals for the number of calls are not
reached yet. Calls count reading the skill.
