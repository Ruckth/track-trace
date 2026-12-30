# Browser verification

How the Ticket browser checks run, what each one proves, where evidence goes,
and how the browser CI job is rolled out. Everything here runs against the
disposable local backend with synthetic fixtures, `MEDIA_CLEANUP_ENABLED=false`,
cleared provider credentials and blocked non-loopback traffic.

## Commands

| Command | What it runs | Typical time (macOS, warm) |
| --- | --- | --- |
| `pnpm test:browser` | Bootstrap stages, all workflow and accessibility checks, then the Ticket Explorer harness check | Varies with suite size |
| `pnpm test:browser --grep "<pattern>"` | Bootstrap, then only matching workflow/accessibility tests (Explorer skipped) | ~1 min + tests |
| `pnpm test:browser --suite customer-queue` | Bootstrap, then customer queue layout, filters and search in `tests/browser/customer-queue.test.ts`. CI runs these in the workspace shard. | ~1 min + tests |
| `pnpm test:explore` | Bootstrap, then the seeded draft exploration (default seeds 1,2,3) | ~1 min |
| `pnpm test:visual --repeat 3` | Builds and serves the synthetic Explorer harness, then compares three states across three captures | ~30 s |
| `pnpm browser:evidence summary` | Stages, failing checks, screenshots and local trace commands from the last run | instant |
| `pnpm browser:evidence verify` | Exit 1 unless `public/` holds only allowlisted, sanitized files | instant |
| `pnpm browser:evidence clean` | Delete `test-results/browser` (traces included) | instant |
| `scripts/browser-linux-rehearsal.sh <docker context> [test:browser args]` | The CI job's steps in a fresh `ubuntu:24.04` container; evidence copied to `test-results/linux-rehearsal/` | ~4.5 min |

Run one browser command at a time per checkout: each owns the local backend and
resets `test-results/browser`. Do not run another `pnpm convex:local` command
meanwhile; the wrapper refuses to start over an interrupted run.

## Bootstrap stages (fail closed)

`scripts/test-browser.mjs` runs each wrapper command as a named stage and logs
it, sanitized, to `public/logs/runner.log`. A nonzero stage stops the run with
`Browser checks did not complete: stage <name> failed`, exit 1.

1. `cleanup-flag` sets `MEDIA_CLEANUP_ENABLED=false` before the schema push.
2. `schema-push` pushes functions and schema to the local backend.
3. `cleanup-flag-verify` reads the flag back and refuses anything but `false`.

Cold checkouts (no `.convex/local/default/config.json`, as on a fresh CI
runner) cannot run env commands yet: the wrapper fails with `Local backend
startup failed` and the run stops at `cleanup-flag` (found by the Ubuntu
rehearsal). The runner therefore runs `schema-push-cold` first there. A new
backend has no environment variables, and only the exact value `true` enables
cleanup, so it is off; `cleanup-flag` and `cleanup-flag-verify` follow before
any fixture or browser runs.
4. `fixture-env-*` sets local-only fixture credentials.
5. `seed` creates synthetic Projects, sessions and Tickets. Its output holds
   session tokens and is never logged.
6. `suite-<name>` starts Vite and the upload API (`servers-ready`), then runs
   `workflows` (workflow + accessibility tests) and `explorer`. Both run even
   if the first fails; the exit status is the first nonzero one.

Provider credentials are deleted from the environment before any child starts.
Every browser context aborts non-loopback requests and records the host in the
manifest's `blockedHosts` (for example `fixture.invalid`, the fake media URL).

## Evidence layout

`test-results/browser/` is ignored by git. Set `BROWSER_EVIDENCE_DIR` to a
different subdirectory of `test-results` to retain separate runs.

| Path | Content | Uploaded by CI |
| --- | --- | --- |
| `public/manifest.json` | commit, Node, platform, Chromium version, locale, timezone, stages with exit codes and durations, every check with status, duration, sanitized first error, screenshots, viewport and app language | on failure |
| `public/logs/runner.log` | sanitized bootstrap and suite output | on failure |
| `public/logs/<suite>-failures.log` | sanitized assertion and stack for each failed check | on failure |
| `public/screenshots/*.png` | viewport screenshot of every open page of a failed check, taken before its contexts close; Explorer harness screenshots | on failure |
| `public/explore/*.json` | seed, config, fixture description, resolved action sequence and first failure | on failure |
| `local/traces/*.zip` | Playwright trace (DOM snapshots, network, console) of each failed check | never |

Traces are on by default locally and off in CI (`BROWSER_TRACE=on|off`). Open
one with the command `pnpm browser:evidence summary` prints:
`pnpm exec playwright show-trace test-results/browser/local/traces/<name>.zip`.

Sanitizing redacts the local fixture passwords and secrets, any environment
value whose name contains TOKEN, SECRET, PASSWORD, PEPPER or ADMIN/DEPLOY_KEY,
session tokens registered by the test harness, hex strings of 44 or more characters, bearer
values, JWTs, URL query strings and `token=`/`secret:`-style pairs.
`verify` re-sanitizes every text file and refuses any change, any file outside
the allowlist, symlinks, and any `.png` without a PNG header.

Clean up with `pnpm browser:evidence clean`.

## Verification map

Each check's invariant, the durable state it confirms, and its evidence.
Workflow checks live in `tests/browser/workflows.test.ts`,
`tests/browser/workflows-composer.test.ts` and
`tests/browser/staff-questions.test.ts` (staff side of customer questions; CI
runs it in the workspace shard, and `STAFF_SHOTS=<directory>` keeps screenshots). Accessibility checks live
in `tests/browser/accessibility.test.ts`.

| Journey | Selectors | Invariant | Durable state checked | Scope |
| --- | --- | --- | --- | --- |
| Draft focus, pin, camera teardown (staff/customer × en/th) | `#title`, `openMedia`, `addPin`, camera dialog | focus moves to the title and back to the file; every preview URL and camera track is released on remove and session expiry | none (no write); `draftStats` | provider uploads aborted, asserted 0 |
| Camera in the chat (`chat-camera`) | camera button of the reply box, the shutter, small and full view, Back | photos stay in the draft, Back closes the camera only, the stream stops while somebody types and on close | none (no write) | Chromium's false camera |
| Paste, drop and photos on their way (`composer-sending`) | the reply box and New issue, `outgoing-reply` | a photo stands in the chat at once and is saved once; words pass it; Cancel brings back words, photos and quote | `messages`, exactly one message per Send | uploads answered by the test, 0 to the provider |
| Text-only creation (×4) | composer submit | one submit creates one Ticket without review steps | `getTicket` title and media; a customer's words are both topic and description | |
| New issue (customer) | `#customer-ticket-description`, `data-made-topic`, `#customer-ticket-title` after Change, `chat-layer` | one question makes the topic, also in Thai; a photo alone is enough; nothing at all says what to add; from 1024 px the form lies over the chat only, and closing it or opening another issue keeps the place in the chat and the sending | `getTicket` topic, description and media | |
| Project switch keeps captured draft (×2) | `Choose Project:` menu button → `menuitemradio`, resume | a draft keeps its Project after switching | `searchTickets` in POS; edit undo and conflict preserve server title | |
| Cancel, retry, discard (×4) | `cancelUpload`, `discardDraft` | lost responses retry with identical intent; discard releases previews | exactly one Ticket per title | fake provider receipts recorded on the local backend only |
| Lost Project access (two Projects → one) | Project menu, membership removal | both choices listed before revocation; then the single-Project label and `project=APP` URL replace the menu; the captured POS draft stays resumable and discardable and the next draft belongs to APP | membership restored in `finally` | |
| Operations health (en/th) | `healthTitle` dialog | only booleans and counts shown | no secret strings in dialog text | |
| Purge requeue confirmation (en/th) | browser `confirm` | dismiss sends nothing; accept sends one requeue | transport fixture, no deletion scheduled | |
| Staff sign-in rate-limit action | `#staff-password` | wrong then right password | session reaches the workspace | |
| Per-Project views, Focus, result-leave notices, deferred status | view group, Focus, status | view and focus restoration | `getTicket` versions | |
| **Staff archive and restore** | detail `More` → `Archive`, `alertdialog` Cancel / Escape / Archive, archive list `Restore` | Cancel and Escape write nothing and return focus to Archive; confirm archives; restore returns the same Ticket | `lifecycle`, `version` unchanged after dismissal; `archived` with `archivedAt` and the same `tagIds`; `active` with the same `tagIds` after restore | |
| Keyboard pin placement (en/th) | `markPoint` surface, arrow keys | keyboard-only placement and move | marker position | |
| Phone layouts (×4) | 320/390 px | no page or surface overflow; three Tickets in three activations | URL `ticket` param | |
| **Axe canary** | injected unnamed `<button>` | the configured scan reports `button-name` | — | proves scan sensitivity |
| **Keyboard-only creation** (staff en, customer th) | Escape, Enter, Tab ×25, Shift+Tab ×25, implicit submit | Escape returns focus to New Ticket; Tab stays in the staff modal; empty submit keeps focus on the first field with `aria-invalid` and `aria-describedby` → what is missing; typing clears it; Enter creates (a customer presses Send), and the new Ticket opens and takes the focus | `getTicket` title | axe on composer and validation state |
| **Media dialog** (staff en, customer th) | `openMedia`, Escape | Tab stays in the nested modal; Escape returns focus to the file | — | axe on media dialog |
| **Archived details and Operations health** (staff en/th) | archive list, `restore`, `detailBack` | archived details have no Edit; Back returns focus to the row | backend-archived Ticket | axe on both |
| **List beside the chat** (`tests/browser/customer-queue.test.ts`) | issues for Alice at 1280, 1024 and 1023 px | the page never scrolls from 1024 px, and list and chat keep their own places; on paper the issue is whole and the list is gone; the list width by mouse, keys and click, after a reload and in a smaller window; Alt with an arrow is one step back, and an issue that was only passed stays new; "/" and "ฝ" in the reply box stay text; "Not sent" on the row until it is sent; a photo dropped on another issue waits in its box, and on top of the list it begins a new issue | conversation page | failure screenshots |
| **Component harness** (`tests/browser/components.test.ts`) | `tests/browser/components.html`: real `ProjectSwitcher`, `CustomerTicketRow`, `AppToaster` + `ticketOperations` | three→two Projects keeps exact choices, checked state and keyboard selection; Create Project is separate; menus stay 8 px inside the viewport at 320/375/390/768/1280 from both edges with a long Thai name; rows show one shaped status mark, the written status and one excerpt at every width (light/dark), forced colors and grayscale keep every mark; two status updates keep independently bound Undo actions | in-memory only | screenshots `components-*.png` |
| **First screen** (`tests/browser/first-screen.test.ts`) | `/customer/login`, language choice, reload | only the reader's text file is asked for; the other follows and switching works offline; a missing text file shows the reload page; a failed switch keeps the language and says so; no saved session shows the form before the server answers | none | text files blocked per case |
| **Image encoders** (`tests/browser/encoders.test.ts`) | `tests/browser/encoders.html`: the app's `optimizeBrowserImage` (worker) and `prepareRaster` (main thread) with Chromium's canvas encoders | a resized photographic JPEG becomes a lossy image under half its size with the same result in the worker and on the main thread; a wide screenshot with small coloured text keeps the strict pixel comparison; translucent pixels keep exact alpha; stored bytes carry no EXIF, XMP or colour profile; a single-frame GIF is a still; a small animated GIF keeps its three frames; an animation over 1920 px reports `IMAGE_ANIMATION_UNSUPPORTED` | generated fixtures only | failure screenshots |
| Before/after route evidence (`EVIDENCE_LABEL=<label> pnpm test:browser --grep evidence`) | `tests/browser/evidence.test.ts` | composer, queue, header menu, Project menu, detail and toast for customer/staff in en/th at 1280 and 390 px | synthetic seed only | screenshots `evidence-<label>-*.png` |
| Ticket Explorer harness | `tests/browser/explorer.html` | table/board, filters, dates, urgency, pagination, archives, Thai, phone overflow | in-memory only | screenshots in `public/screenshots/explorer-*.png` |
| Draft exploration | see below | model properties after every action | none written | seeds, budget, replay |

### Accessibility scope and exclusions

Scans use axe-core 4.14.0 (pinned in `pnpm-workspace.yaml`) with tags
`wcag2a, wcag2aa, wcag21a, wcag21aa, wcag22aa` over the whole document, so
content a modal fails to hide is reported too. Exclusions live in
`tests/browser/a11y.ts`; each names one rule, a node matcher, a reason, an owner
and a review date. There are no entries now.

Manual screen reader passes are not automated. Before promoting the scans,
run VoiceOver (macOS) on keyboard-only creation with a validation error in
English and Thai and record the result here.

## Visual pilot (go/no-go)

`scripts/visual-pilot.ts` captures three Explorer harness states
(`explorer-table-desktop`, `explorer-board-desktop`, `explorer-table-phone`)
with Chromium from the lockfile, DPR 1, `en-US`, UTC, light scheme, reduced
motion, a frozen clock and fixed synthetic Tickets, and compares pixels with
pixelmatch (threshold 0.1, 0 differing pixels allowed).

- `pnpm test:visual --update` writes a baseline to
  `test-results/visual-baseline/<platform>-<arch>/` (local, not committed).
- `pnpm test:visual` compares with it; diffs go to `test-results/visual/diff/`.
  Missing baseline: exit 3. Any diff: exit 1.
- `pnpm test:visual --repeat 5` requires identical repeats (no baseline needed).
- `pnpm test:visual --probe` adds a 4 px left padding to `main` and must detect
  a diff in every state; it exits 1 if the comparison misses it.

Measured 2026-11-19: 12/12 macOS repeats and 6/6 Linux container repeats
matched at 0 px after waiting for the lazily loaded filter controls (the first
attempt caught a 544 px "Syncing" fallback, which the wait fixes); the probe
produced 29092, 26175 and 8801 differing pixels.

Decision: **go** for local before/after review and for the CI stability step
(advisory, captures uploaded for review); **no-go** for a blocking CI gate until
a Linux x64 baseline has matched across 10 hosted runs and a maintainer has
reviewed it. Fonts come from the OS, so macOS and Linux baselines differ.

## Draft exploration

`tests/browser/explore-draft.ts` is a scoped Playwright exploration of a
synthetic customer draft (`alice@local.test`, Projects POS and APP, generated
PNGs). A seeded PRNG chooses valid actions: name the draft (always first, which
captures POS), add a file, keyboard-reorder, remove (confirming when pinned),
add a pin, open media and press Escape, close, resume, switch Project. After
every action it checks:

- `no-page-errors` and `no-provider-uploads`;
- `preview-release`: live object URLs equal the model's file count;
- `file-order`: preview order equals the model;
- `captured-project`: the open draft still shows Point of Sale (POS) whichever
  Project is selected;
- `focus-return`: Escape from media returns focus to its file;
- at the end, `discard-releases-all`: every created preview URL is revoked.

Controls: `EXPLORE_SEEDS` (default `1,2,3`), `EXPLORE_ACTIONS` (20),
`EXPLORE_BUDGET_MS` (90000 per seed; no new actions after it), `EXPLORE_REPLAY`,
`EXPLORE_PROBE=leak` (a synthetic fault: `URL.revokeObjectURL` becomes a no-op).
A failing seed writes `public/explore/seed-<n>.json`; replay it exactly with
`EXPLORE_REPLAY=<file> pnpm test:explore` (add the same `EXPLORE_PROBE`).

Measured 2026-11-19: seeds 1, 2 and 3 hold every property (20 actions each,
4-9 s). The first seed 3 run failed at step 13 because a new pin click landed on
an existing marker; the retained call log and screenshot showed the harness
fault, fixed by placing pins on a grid. With `EXPLORE_PROBE=leak`, seed 3 fails
at step 5 (`preview-release: 2 live preview URLs for 1 files`) and
`EXPLORE_REPLAY` of its JSON reproduces the same step and message.

Before proposing a fix for a discovery, reproduce it as a deterministic test in
`tests/browser/workflows-composer.test.ts` and have a person review it.
Exploration stays outside `pnpm test:browser` and CI.

Bombadil was not adopted for this pilot: it is a separate experimental binary
outside the pnpm lockfile, its replay is documented as experimental, and the
Playwright fixtures here already provide the instrumented draft, session setup
and provider blocking the properties depend on. Revisit it if the scoped
Playwright exploration finds that its fixed action set misses real defects.

## Browser CI rollout

`.github/workflows/browser.yml` (`browser / browser-workflows`) runs on every
pull request, pushes to `main` and manual dispatch, on `ubuntu-24.04`, Node 24
and the lockfile's pnpm and Playwright. It has read-only `contents` permission,
no secrets, and `persist-credentials: false`.

Four jobs each seed a disposable backend. The composer job covers the composer,
accessibility, routing, components, encoders and Explorer. The chat job covers
the customer chat and the component gallery. The customers job covers what
customers and staff tell each other: LINE, closing, news, reports, prices and
notes. The workspace job covers the rest of the workflow checks and runs the
advisory visual pilot.
`browser-workflows` passes when all jobs pass. Each shard publishes its own
sanitized failure evidence. To reproduce one, run
`pnpm test:browser --suite composer`, `--suite chat`, `--suite customers` or
`--suite workspace`.
The aggregate check logs the matrix result and fails when any shard
fails or is cancelled. Track runs superseded by a newer PR push separately
when collecting rehearsal results.

| Phase | Gate | Owner |
| --- | --- | --- |
| 1. Advisory (now) | The job runs and reports; it is not a required check. `pnpm check` stays browser-independent. | CI maintainer |
| 2. Rehearsal | Collect 10 representative first attempts on PRs: duration, pass/fail, cause. Record fixture/environment failures separately from product failures. Resolve every unexplained failure. Open one failing artifact and confirm it explains the failure. | CI maintainer |
| 3. Required | A GitHub maintainer adds `browser-workflows` as a required status check on `main` and confirms on a rehearsal PR that red blocks merge and green allows it. | Repository maintainer |
| 4. Review | One month after phase 3: runtime, flaky first attempts, artifact usefulness, confirmed regressions. Decide whether exploration or a visual gate is worth adding. | CI and frontend maintainers |

Temporary exemption: for a diagnosed harness fault, the repository maintainer
may remove the required rule with a named owner, a linked issue and an expiry
date (at most 14 days); the route back is the phase 2 gate on the fix.

Uploaded evidence is public (this repository is public). Only
`test-results/browser/public/` is uploaded, only on failure, only after
`pnpm browser:evidence verify` passes, with 7-day retention. Raw traces are never
uploaded; enable a trace upload only after inspecting a sample and agreeing
with the repository maintainer that it is safe.

### Rehearsal record

| Date | Where | Commit | Result | Duration | Notes |
| --- | --- | --- | --- | --- | --- |
| 2026-11-19 | macOS arm64, warm | 55cc64d (main) | 33/33 workflows + Explorer pass | 148 s tests | baseline before this change |
| 2026-11-19 | macOS arm64, warm | this branch | 40/40 + Explorer pass, twice | 138 s, 139 s end to end | after fixing a confirm-dialog race in the new archive journey |
| 2026-11-19 | macOS arm64 | this branch | deliberate failures in the archive journey and Explorer: exit 1, both entry points failed and captured, 2 screenshots, 2 local traces (47 and 229 files), `verify` passed | 202 s | probe edits reverted |
| 2026-11-19 | macOS arm64 | this branch | port 4170 held by another process: exit 1 at `cleanup-flag`, `runner.log` and manifest name the stage, no checks run | 32 s | bootstrap probe |
| 2026-11-19 | Ubuntu 24.04 arm64 container (colima), cold | this branch | first attempt: exit 1 at `cleanup-flag` (cold backend); fixed with `schema-push-cold` | 82 s | real cold-path finding |
| 2026-11-19 | Ubuntu 24.04 arm64 container, cold, `CI=true` | this branch | 40/40 + Explorer pass; 4 allowlisted files; visual repeats 0 px | 256 s incl. install | traces off |
| 2026-11-19 | Ubuntu 24.04 arm64 container, `CI=true` | this branch | deliberate archive failure: exit 1, screenshot + logs + manifest, no trace, `verify` passed | — | hosted x64 runner still pending |
