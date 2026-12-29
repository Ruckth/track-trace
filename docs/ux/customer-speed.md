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
`SPEED_OUTPUT=result.json` narrow or change a run. `SPEED_CPU=4` slows the
processor like a cheap phone, and `SPEED_SCREEN=computer` uses a wide screen.
Compare builds in one run: the numbers move with the load on the machine.

A normal run also times a photo (from the picker to the chat) and the camera.
Three slower measures run only when `SPEED_ONLY` names them: `long` (a chat of
300 messages), `typing` (from a key press to the letter) and `memory` (10 issues,
10 photos and the camera, twice).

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

### The chat, 27 December 2026

Median of 9 runs, `SPEED_CPU=4`, in milliseconds. Before is the app without the
chat (`b3d3f3c`), after is the chat. Other work ran on the same computer, so do
not compare these with the table above.

| Wait | Before | After |
| --- | ---: | ---: |
| Sign-in page: form ready | 2288 | 2303 |
| First visit: list | 3040 | 3059 |
| First visit: pictures in the list | none | 5196 |
| Coming back: list | 477 | 514 |
| From a link: messages | 983 | 1012 |
| Open an issue: messages | 199 | 210 |
| Open an issue: small pictures | 1510 | 1543 |
| Open an issue: data | 443 KB | 431 KB |
| Open a photo: sharp | 164 | 224 |
| Send a reply: shown | 108 | 114 |
| Open questions: first one | 150 | 145 |
| Search: results | 78 | 83 |
| New issue: sent and open | 525 | 540 |
| Photo: ready in the box after picking | 37 | 179 |
| Photo: in the chat after Send | 1983 | 106 |
| Photo: fully sent | 1987 | 4902 |
| Photo: data sent | 84 KB | 377 KB |
| Camera: ready after the tap | none | 351 |

A chat of 300 messages and typing, median of 7 runs:

| Measure | Before | After |
| --- | ---: | ---: |
| Open | 106 | 109 |
| Scroll to the first message | 6038 | 3947 |
| Longest frame while scrolling | 27 | 17 |
| Memory at the first message | 16.9 MB | 13.4 MB |
| One letter, short chat (`SPEED_CPU=4`) | 12 | 9 |
| One letter, 300 messages (`SPEED_CPU=4`) | 68 | 47 |

Three things are slower. A photo opens over the whole screen now, which takes
about 60 ms longer to build than the old view inside the issue. A picked photo is
made small before it shows, so that ten of them fit an older phone's memory. And a
photo is stored up to 1920 pixels on either side, so it is bigger to upload.

## What keeps it fast

1. **The page draws its first screen itself.** `src/app/first-paint.ts` runs from
   the HTML, before any file arrives. The stylesheet sits below it. It is dark on a dark
   phone (`src/app/look.ts`), so nothing white shows first.
2. **Coming back shows the last list at once** (`src/lib/last-seen.ts`). See
   [identity](../identity.md#how-a-session-becomes-access) for what is kept.
3. **A link asks for its issue and its messages together**
   (`adapters/first-questions.ts`).
4. **An issue is ready before the tap.** The first six rows, and any row under a
   finger, keep what they open with live (`adapters/open-early.ts`).
5. **Small pictures are small.** The sender makes a copy of a few KB together with the
   photo. The browser keeps both for 7 days, because the address of a photo stays the same.
6. **A photo opens at once.** The first one downloads quietly behind the
   messages, the next one while you look, and the small copy stands in meanwhile.
7. **A sent reply appears at once**, photos too, drawn from a small copy on the
   phone. Photos upload one at a time behind it, and words never wait for them.
8. **Search answers from the loaded rows first.** What the server finds is added
   below them, so no row moves away under a finger.
9. **An issue without files skips the upload step**, one round trip less.
10. **The photo viewer downloads with the first photo**, not on the first tap.
11. **Typing does not redraw the messages.** `chat/use-thread.ts` builds its lists
    in a plain function, so that they stay the same while somebody types. Keep
    what the chat passes to its messages free of the typed words.
12. **The code for photos downloads when the finger touches the photo button**,
    while the phone's picker is open.

Not done: uploading photos while the customer is still writing. Files would leave
the phone before Send, and abandoned ones would stay in storage while media
cleanup is off.
