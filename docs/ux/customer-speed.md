# Customer speed

How long a customer waits, on a phone with a slow connection, and what keeps the
waits short.

## Measure

`pnpm speed:customer` plays the customer's steps in headless Chromium through an
emulated line (150 ms round trip, 1.6 Mbps) and prints the median of each wait.
It writes only to this checkout's local backend, which must be running
(`pnpm convex:local dev`). Build once per version you compare:

```bash
VITE_CONVEX_URL=http://127.0.0.1:<convex port + 100> pnpm exec vite build --outDir /tmp/speed/new
pnpm speed:customer /tmp/speed/before /tmp/speed/new
```

`SPEED_RUNS`, `SPEED_ONLY=open,search`, `SPEED_RTT_MS`, `SPEED_DOWN_BPS` and
`SPEED_OUTPUT=result.json` narrow or change a run. Compare builds in one run: the
numbers move with the load on the machine.

Median of 5 runs, 25 December 2026, in milliseconds. About 360 ms of each first
visit is Chrome starting up. The picture server was already awake.

| Wait | Before | After |
| --- | ---: | ---: |
| Sign-in page: something on screen | 2176 | 872 |
| Sign-in page: form ready | 2204 | 2186 |
| First visit: something on screen | 2168 | 876 |
| First visit: list | 3064 | 2868 |
| Coming back: list | 988 | 409 |
| From a link: messages | 1187 | 866 |
| Open an issue: messages | 458 | 97 |
| Open an issue: small pictures | 5682 | 641 |
| Open an issue: data | 891 KB | 289 KB |
| Open a photo: sharp | 389 | 92 |
| Send a reply: shown | 314 | 90 |
| Open questions: first one | 432 | 93 |
| Search: results | 508 | 18 |
| New issue: form | 95 | 100 |
| New issue: sent and open | 684 | 473 |
| New issue: ready to add more | 875 | 492 |

## What keeps it fast

1. **The page draws its first screen itself.** `src/app/first-paint.ts` runs from
   the HTML, before any file arrives. The stylesheet sits below it.
2. **Coming back shows the last list at once** (`src/lib/last-seen.ts`). See
   [identity](../identity.md#how-a-session-becomes-access) for what is kept.
3. **A link asks for its issue and its messages together**
   (`adapters/first-questions.ts`).
4. **An issue is ready before the tap.** The first six rows, and any row under a
   finger, keep what they open with live (`adapters/open-early.ts`).
5. **Small pictures are small.** `/api/small-picture` makes a 160 px copy of an
   uploaded photo, a few KB instead of about 200 KB. It needs `UPLOADTHING_TOKEN`
   on the web server; without it the original shows. Caches keep a copy for up to
   7 days, also after its photo was deleted.
6. **A photo opens at once.** The first one downloads quietly behind the
   messages, the next one while you look, and the small copy stands in meanwhile.
7. **A sent reply appears at once**, and its words return to the box if sending
   fails. Replies with files still wait for the upload.
8. **Search answers from the loaded rows first.** What the server finds is added
   below them, so no row moves away under a finger.
9. **An issue without files skips the upload step**, one round trip less.
10. **The photo viewer downloads with the first photo**, not on the first tap.

Not done: uploading photos while the customer is still writing. Files would leave
the phone before Send, and abandoned ones would stay in storage while media
cleanup is off.
