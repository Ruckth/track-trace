# Check: what is wrong, and what is left

For the team, after somebody looked through several screens. One table: screens down, kinds of
problem across. `page new check` writes an example that runs: change its words and names.

```json
{ "place": "form", "kind": "use", "level": "medium", "status": "planned",
  "label": "Three questions at once", "problem": "One field asks three things.", "fix": "One field for each.",
  "before": { "open": "scene:home", "tap": ["button:New issue"], "target": "field:Details" } }
```

| Field | Write |
| --- | --- |
| `places` | `[{ id, name, who?, screen? }]`, up to 12. `screen` only when it is another person or device than the page's own |
| `kinds` | `[{ id, name }]`, up to 6. Name what should be true: "Easy to read", "Nothing missing" |
| `level` | `serious`: people cannot finish or lose money. `medium`: they get stuck. `small`: it looks wrong |
| `status` | `planned`, `half` (some of it is fixed) or `fixed` |
| `label` | At most 24 characters: it stands in the table. `problem` and `fix` at most 140 |
| `before` | `open`, `target`, and `tap` for what to press first (`"field:Name=words"` types). Kinds of names: [result.md](result.md), "A move" |
| `after` | The same, for `fixed` and `half` |

Never write a total. The page counts and sorts, worst first. `half` counts as left.

## After a fix

1. Keep `before` exactly as it is. Its picture was taken when the problem was there and stays in
   `.look/`. The command warns when it had to take it again: then use a picture of your own.
2. Change `status` and `fix`, and add `after`.
3. `check`, look at the sheet, then `publish … --replace <pageId>`: the same link shows what is left.

Your own pictures: `"before": { "picture": "old.png", "spot": [left, top, width, height] }` in
percent, or `"target": "text:…"` on a Mac.

## Before you publish

- An empty cell says OK. Take a column out when you did not look for it on every screen.
- One problem, one item. The same problem on two screens is two items.
- `checks` says how you looked and, in `notChecked`, what nobody looked at. It is never empty.
- Say only what the picture shows.
- The page starts with staff only. Whether the customer sees it is for a person to decide.
