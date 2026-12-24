# Result: what changed

For the person who asked for the work. Order of parts: how it works now, what changed, what
was checked, what they still have to do. `page new result` writes a complete example that runs:
change its words and moves. `status`, `needs`, `numbers`, `compare` and `links` are optional.

## A move

| `act` | Also write | The reader sees |
| --- | --- | --- |
| – (only look) | `target` | The camera goes there |
| `tap` | `target` | A finger, or a mouse arrow on a computer. The picture is from before the tap |
| `type` | `target`, `value` | Letters come one by one |
| `switch`, `check` | `target` | The knob slides, the tick appears |
| `pick` | `target` | The frame slides from the old choice to the new one |
| `attach` | `file` | The photo drops in. Tap the button that chooses the file first |
| `copy`, `scan` | `target` | The number lifts, a line goes over the code |

- `target`: `button:` `field:` `switch:` `check:` `radio:` `tab:` `link:` `menu:` `image:` `text:`
  and the exact name. Is the name there twice? Add `"in": "dialog:…"` (also `region:` `group:`
  `list:` `item:` `form:` `tabs:` `nav:`).
- `open`: only when a step starts on another screen. Later steps go on where the last one ended.
  An address such as `/customer?project=POS`, or a prepared screen: `scene:home`,
  `scene:question-waiting`, `scene:resolved` ("Is it fixed?"), `scene:confirmed` (fixed, and they
  said yes), `scene:with-photos` for a customer; `scene:ticket-new`, `scene:ticket-answered` (the
  customer replied), `scene:ticket-plan` (to approve), `scene:ticket-steps` for staff.
- A choice can go on to the next question by itself. Then there is no `tap` on "Next".
- `names` says `(icon only)` when a button has no words. Then say what the icon looks like in `do`.
- `file`: `sample:slip` (a Thai transfer slip), `sample:screen` (a till with a printer error),
  `sample:counter` (a shop counter), or a photo next to the JSON file.
  On the screen it is called `image:slip.png`.
- A `tap` picture is from before the tap. End with a move that only looks (`target` without
  `act`), so the reader sees what came of it, and write `result` from what that picture shows.
- `say`: at most 24 characters. Up to 4 moves in a step.

## The other parts, each at most once

| Part | Fields |
| --- | --- |
| `compare` | `items: [{ before: { picture, text }, after: { picture, text } }]`, your own pictures |
| `numbers` | `items: [{ label, now, to, unit, note? }]`, only numbers somebody measured |
| `checks` | `checked: [text]`, `notChecked: [text]`. `notChecked` is never empty |
| `needs` | `items: [{ what, why? }]`, one to three simple things |
| `tasks` | Instead of `needs`, when people wait for each other or somebody has to say yes: [parts.md](parts.md) |
| `pairs` | The same fact in two systems: [parts.md](parts.md) |
| `match` | Whether every amount in two exports agrees: [parts.md](parts.md) |
| `links` | `items: [{ label, url }]` |

A Result needs `checks`, and `steps`, `compare`, `pairs` or `match`.

## Your own pictures

`page new result <folder> --own-pictures` writes an example. Put PNG, JPEG, WebP or AVIF files next to the JSON file:
`{ "picture": "after.png", "act": "tap", "target": "text:บันทึก" }`. A Mac finds the word on the
picture. Take the picture **after** the action. For `switch`, `check` and `attach`, and on other
computers, write `"spot": [left, top, width, height]` and `"on"` in percent of the picture. `scan` and a move that
only looks need `spot` alone.
