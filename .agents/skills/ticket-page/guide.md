# Guide: how to do it

For a customer or a colleague who asks "how do I…?". `page new guide` writes a complete example
in two languages that runs. Moves (`act`, `target`, `in`, `value`, `file`, `open`) are the same as in
[result.md](result.md), section "A move": read that section too.

## Two languages

- Thai is always there. Write `{ "th": "…", "en": "…" }` everywhere, or Thai text only.
  For Thai only, also write `"screen": { "device": "phone", "lang": "th" }`.
- Leave `lang` out of `screen`, and the command takes every picture in both languages. Then give
  `target`, `in` and `value` per language too:
  `"target": { "th": "button:ส่งเรื่อง", "en": "button:Send" }`.
- Get the names with `./ticket page names scene:home --lang th` and `--lang en`.
- A name that is the same in both apps, such as a file name, stays plain text.

## Parts

| Part | Fields |
| --- | --- |
| `steps` (must) | `sections: [{ id?, name, items: [step] }]`. A step: `do`, `moves`, and `open?`, `more?`, `result?` |
| `start` | `items: [{ label, more?, icon, section }]`, up to 3 tasks people come for. `section` is an `id` |
| `states` | `items: [{ name, means, colour, icon }]`. `colour`: `grey` `blue` `amber` `green` `red` |
| `help` | `items: [{ ask, answer, icon?, steps?, look?, tested?, section? }]`. `section` adds "Show me how". The rest is in [parts.md](parts.md) |
| `pairs` | The same fact in two systems: [parts.md](parts.md) |

`icon`: `archive` `bell` `camera` `circle` `circle-check` `circle-dashed` `circle-help` `circle-x`
`clock` `folder` `hand` `inbox` `list` `loader` `lock` `log-in` `message-circle` `package` `plus`
`receipt` `search` `send` `settings` `store` `user` `users` `wallet` `wrench`.

## A good guide

- One section per task, 2 to 6 steps each. Every section starts with its own `open`, so it can be
  taken again alone.
- One action per step. What came of it goes in `result`, with a last move that only looks.
  After `attach` leave that move out: its picture shows the photo already.
- What the app does not show, such as a printed page or a phone call, goes in `help`.
- Customers read "issue" and "เรื่อง", staff read "Ticket".
- Length limits: `do` 90, `more` and `result` 100, `say` 24, `answer` 160, `means` 90 characters.
