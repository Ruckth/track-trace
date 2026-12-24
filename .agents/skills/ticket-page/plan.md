# Plan: what we will build, before it is built

For the person who has to say yes. They try the design, choose, and see what it does and costs.
`page new plan` writes a complete example that runs: `plan.json` and `design.html`. Change both.
Starting from a real screen? Delete the example's `design.html` first and keep `plan.json`.
A Plan needs `design` or `flow`. Every other part is optional; use only what helps to decide.

## Start from the real screen

When the app already has the screen, do not draw it again:

```bash
./ticket page grab scene:home --tap "button:New issue" --out ./my-plan --name form --lang en
./ticket page grab scene:ticket-new --out ./my-plan --name ticket --device computer
```

The first is what a customer sees on a phone, the second what staff see on a computer. All prepared
screens are in `./ticket page grab --help`. `--lang` is the language of the app, `th` when you leave
it out.

It adds the screen to `design.html` as `<template data-screen="ticket">`, with small pictures and a
`data-a` name on every button and field, and prints those names. `--name` is the name in
`screens`. `--part "dialog:…"` takes one part, `--tap` presses something first. Then change only
what is new in that HTML. No script is needed: the last name in `do` leads to the next screen, and
`data-go="other"` on a button leads to another one.

When a grabbed screen changes with what a person does, add a script with `draw()`. `show(name, change)`
draws that template with its clock and its frame, after `change` did what it wants with it:

```html
<script>
const START = { at: "form", due: "" };
const ACT = { due: value => share({ due: value }) };
function draw() {
  show("form", screen => {
    screen.querySelector("#calendar").hidden = state.answers.how !== "calendar";
    screen.querySelector(`[data-a="due:${state.due}"]`)?.setAttribute("aria-pressed", "true");
  });
}
</script>
```

`show()` alone draws the template of `state.at`. Write attributes in `change`, not values
(`setAttribute("value", …)`). The last name in `do` still leads to the next screen, unless its action
is in `ACT`. A button without an action does nothing, so its `data-a` can stay. The phone's clock takes
42 points of the height: a tall dialog may need a smaller `max-height`.

## `design.html`

One file, at most 64 KB, everything inside it. Pictures are `{{name.png}}`, next to the file.

| You write | It does |
| --- | --- |
| `const START = { … }` | What the design remembers at first. Every step starts from it plus its `set` |
| `const ACT = { pay: value => share({ at: "done" }) }` | One line per action. `share` changes the state on both devices |
| `function draw() { put(html) }` | Draws the whole screen each time. Only what changed is touched |
| `data-a="pay"`, `data-a="time:2"` | A person can press it. The second one calls `time("2")` |
| `data-fill="มะลิ ตัวอย่าง"` on a field | What the player types. A field calls its action with the text |
| `data-busy="กำลังส่ง…"` | The button is busy for a moment, then it acts |
| `data-k="sum"` | Glows once when its text changes |
| `data-s="pay"` | Another value: a new screen that comes in, not the old one changed |

You also have `state` (`at` is the screen, `answers` the choices), `device`, `language`, `still`,
`svg(path, size)`, `bar()` (clock and battery) and these classes: `ph` `btn` `btn line` `row` `col`
`mut` `tag amber|green|red|grey|soft` `in` `pop` `slide` `dots` `hl` `sheet` `shade` `dialog` `toast`.
`--p` and `--s` are the main and the soft colour.

The motion comes from the element: a field is typed into, a `role="switch"`, tab or `aria-pressed`
choice changes at once, a button is pressed, something outside the view is swiped to. Never draw a
hand or a cursor yourself.

## The parts, each at most once

| Part | Fields |
| --- | --- |
| `design` | `file`, `screens: { id: { on: "phone" or "computer", name, note, set?, do?, when? } }`, `routes: [{ name, icon, path: [id or { id, note?, set?, do? }], when? }]`, `size?` |
| `decisions` | `questions: [{ id, prompt, show?, options: [{ id, label, hint?, icon? or colour?, recommended? }] }]` |
| `merge` | `from`, `to`: `{ name, note? }`, `has: [text]`, `items: [text]`, `after?`, `rules: [{ do: "moves" or "first" or "stays", what }]` |
| `flow` | `lanes: [text]`, `nodes: [{ id, lane, icon, label, note }]`, `routes: [{ label, path: [id], back? }]` |
| `stages` | `items: [{ icon, title, get, done }]` |
| `money` | `vat`, `items: [{ id, icon, label, hint?, price, per?, fixed? or on? or when? }]`, `pay: [{ share, label }]`, `note?` |
| `numbers` | `items: [{ label, now, to, unit, note? }]`, only numbers somebody measured |
| `help` | `items: [{ ask, answer, icon?, steps?, look?, tested?, open? }]`, see below |
| `chips`, `tech` | `items: [{ icon, label }]`, `rows: [{ what, how }]` |

- `do` names what a person does on that screen, in order, by its `data-a`. An empty list means time passes.
- Always show one way where it says no: a wrong slip, no money, no internet.
- `when: { "how": "qr" }` shows a screen, a way or a price only with that answer. The first way is always
  shown: put the screens of every answer in its path, each with its own `when`.
- `icon`: one of the names in [icon-names.ts](../../../shared/page-templates/icon-names.ts).
- A question is something only they can decide. At most three, each with what you recommend. The app asks
  them beside the page once a person shares it, and `./ticket answers <TICKET>` prints the choices.
- Price rows with neither `fixed` nor `when` become one more question. After an answer the page cannot
  change or go away.
- `money`: only prices somebody gave you. The page counts the total. `vat` is in percent; without it
  the page says nothing about VAT, so ask. A price with `when` shows only after that choice: write
  the prices in the `hint` of the options too when people should compare them.
- The language comes from the words. Two languages: every text as `{ "th": "…", "en": "…" }`.

## If this happens

`help` answers "what do I do in this case?". One case, one question, in the words of the person who has it.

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

`page check` plays every way and every choice, names a `data-a` that is not there, and puts all
screens on `.look/design.jpg`, also what looks different with another choice. It shows how each screen starts, and only the design;
the prices and questions are in `.look/plan.html`. Look at it once: is it the right app, is every word true, is no real
person's data there?
