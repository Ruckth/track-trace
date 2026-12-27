# Ticket component inventory

Maps each of the 57 examples in the revised component gallery to its production
owner, whether it is **live** (rendered by a routed screen) or **gallery-only**
(a presentation sample with no production caller), and the check that covers it.
The gallery is a visual reference: routed forms keep their own labels, choices,
validation and server contracts, and nothing here adds counts, capabilities or
provider integrations that the product does not have.

## Shared rules

Every state of every shared component is on one page: run the web app and open
`/tests/browser/gallery.html` (`?theme=dark`, `?lang=th`, `?only=tickets`).

- **Size.** Fields, rows and toolbar icons are 44 px on phones and touch screens
  and 32 px with a mouse (`--control` in `src/index.css`). Use `min-h-control` or
  `size-control`, never a fixed height.
- **Buttons.** They are drawn at 36 px on phones and 28 px with a mouse, with
  round ends, and are only as wide as their words in Thai and English. `Button`
  adds an invisible area around itself, so a finger still has 44 px. Do not
  stretch a button (`w-full`, `flex-1`) or give it a height. The browser tests
  measure what a finger can hit with `tests/browser/touch.ts`.
  An action in a line of text (Undo, Change, Show all) is `variant="text"`. Words that
  can be long, such as names and answers, take `wrap`: the button grows instead of
  being cut off. Do not write these two by hand with classes.
- **Long lists.** The React compiler keeps what a row drew for as long as its props
  stay the same. Give rows the Ticket and shared handlers (`onMove(item, status)`),
  and wrap a handler that a screen makes itself in `useStableAction`
  (`src/lib/use-stable-action.ts`). One new function per draw makes every row draw
  again for each key typed in the search.
- **Pictures before words.** `ui/picture-steps` explains how something works as
  two to four pictures with a few words under each. Use it instead of an
  introduction, and keep one short line for what a picture cannot say.
- **Corners.** 8 px fields, 12 px menus, 16 px dialogs, round buttons.
- **Text.** 12 px facts, 13 px controls and secondary lines, 14 px body, 16 px
  dialog titles, 18 px Ticket titles. Phone inputs are 16 px so iOS does not zoom.
- **Color.** Status, tags and urgency use the tones in `ui/chip`. Marks over
  photos use `media-mark` and `media-panel`, which do not change with the theme.
- **Background.** One page color, one line color and one hover color
  (`--background`, `--border` and `--muted` in `src/index.css`). Customers see
  them light or dark, as their phone is set (`src/app/look.ts`); staff always see them
  dark, and paper is always light. No pictures, gradients, blur or tinted boxes.
- **No cards.** `ui/section` has the two layout parts: `Section` starts a part of
  a page with a thin line, `Rows` is a list with thin lines between its rows. A
  box around something means a person can use it: a field, a button or a choice.
  Frames stay around pictures and code. Only what lies over the page has an edge
  and a shadow, with the `floating` class.

`tests/ui_usage.test.ts` fails when a screen goes around these components.

Check keys: **G** `tests/browser/gallery.test.ts` (sizes, overflow and axe for
every shared component on desktop, phone, 320 px and touch tablet, in light,
dark, English and Thai), **C** `tests/browser/components.test.ts` (mounted harness,
`tests/browser/components.html`), **W** `tests/browser/workflows.test.ts` or
`tests/browser/workflows-composer.test.ts`,
**A** `tests/browser/accessibility.test.ts`, **R** `tests/browser/routing.test.ts`,
**X** `tests/browser/explorer-check.mjs`, **E** `pnpm test:explore`,
**V** `pnpm test:visual`, **S** before/after screenshots
(`EVIDENCE_LABEL=after pnpm test:browser --grep evidence`).

## Controls & navigation

| Example | Owner | Disposition | Check |
| --- | --- | --- | --- |
| Buttons | `ui/button` | Live. `busy` shows the spinner and blocks repeat clicks; `hint` shows a visible hint | G, W staff/customer compose submit, A keyboard creation |
| Icon buttons & hint | `IconButton` in `ui/button`, `ui/hint` | Live. The label is both the accessible name and the hint | G, A media dialog, W detail actions |
| Switcher | `ui/segmented` (views, filters, Board lanes, language) | Live. Arrow keys move, Tab stops once. `ui/button-group` is used only by the ReUI filter chips | G, W view restore, X filter chips |
| Wordmark & header | `product-wordmark`, `staff-workspace-navigation`, customer header | Live | W phone surfaces 320/390, S queue |
| Project switcher | `project-controls` `ProjectSwitcher` | Live. Single-choice Base UI menu (radio items, Create Project separate); plain label for one Project | C three→two, keyboard, 8 px bounds at 320–1280 from both edges; W real two→one revocation and draft retention |
| Account & language | customer account menu, staff overflow, `language-menu` | Live. Base UI menus; language is a labelled radio group | W sign-out with draft, account dialog; S menu |
| Action dropdown | `ui/dropdown-menu`, `ticket-row-action` | Live | X table row action, status menu |
| Popover | `ui/popover` | Live (explorer filters, attachment rename); 8 px collision inset | X filter builder, W explorer filters |
| Chips, tags & status marks | `ui/chip`, `ticket-tags`, `ticket-urgency`, `ticket-status-mark` | Live. One 20 px chip; status is a shaped mark plus its written name | G, C five shaped marks, forced colors, grayscale |
| Section, rows, separator & scroll area | `ui/section`, `ui/separator`, `ui/scroll-area` | Live | G, W phone surfaces, A axe scans |
| Expandable section | `ui/disclosure` | Live. Loads on first open; the owner can refuse to close it | G, W detail sections |

## Inputs, filters & forms

| Example | Owner | Disposition | Check |
| --- | --- | --- | --- |
| Text input & search | `ui/field` + `ui/input`, customer search | Live. `Field` connects the label, hint and error. Full row on phones | W customer search and detail return |
| Textarea & validation | `ui/textarea`, `composer-validation` | Live; `aria-invalid` draws the error boundary. The gallery's required-description message is illustrative | A keyboard validation recovery |
| Password & visibility | `auth-screens` | Live | W customer sign-in, account password change |
| Select, checkbox & radio | `ui/select`, `ui/choice` | Live (native controls with the shared look) | G, R classification |
| Numeric & range inputs | explorer `UrgencyEditor`, `ticket-detail-edit` | Live; generic unmounted number/range variants are gallery-only | X urgency range, W detail edit |
| Filter chips & status picker | `customer-portal` status filter, explorer chips | Live | W customer filters, X chips |
| Cascading picker | `reui/cascader`, filter builder | Live | X filter builder |
| Advanced filter builder | `reui/filters` | Live | X advanced rules |
| Tag editor | `ticket-tag-editor` | Live | W tag assignment |
| Ticket wizard | none | **Gallery-only** three-step illustration. Live entry stays the single-form `customer-ticket-wizard` + `TicketComposer` | W create/resume/discard |

## Ticket views & workflow

| Example | Owner | Disposition | Check |
| --- | --- | --- | --- |
| Issue row of a customer | `customer-ticket-row`, words from `customer-queue` (`turnOf`, `firstLine`, `secondLine`) | Live. One design for every section: a bold line, a second line, the time and facts. In Your turn the bold line is what the team asked and the second "Answer" with its topic; without a question the second line asks for an update. Elsewhere they are the topic and who spoke last. There are Yes and No when that is enough, and the first photo with the number of photos. Unsent words stand on it as "Not sent". Files dropped on it wait in its reply box. Number and state show only in search results | G all kinds, light+dark, 320 px, Thai; S queue |
| List beside chat | `customer-portal`, `list-width-line`, `use-row-keys` | Live. From 1024 px list and chat scroll on their own and the page never does. The line between them moves by mouse and keys, and its place is kept. Alt with an arrow goes to the next issue; "/" looks for a word while the chat has the focus. Below 1024 px an issue covers the list. On paper only the issue is left | S customer-queue |
| Ticket row | `ticket-row`, used by `staff-ticket-row` and `ticket-inbox` | Live. Status mark and title, one line of context, then number, time, written status and facts at every width. The whole row opens the Ticket; its next step is a separate button | G, C 320/390/639/640 light+dark, accessible name, focus; S queue |
| Staff board & sortable lane | `staff-board`, `ticket-card`, `reui/kanban`, `reui/sortable` | Live. Cards leave out the description and created date. The title comes first; everything else shares one line with the moves, which are the lane marks on phones. The order of the lanes is chosen in the title line, and on phones in the filter panel. `LaneTicket` keeps a Ticket that did not change from being drawn again; lanes can be dragged between only from 1280 px | W board moves, V board |
| Ticket table & row action | `ticket-table`, `ticket-row-action` | Live. One action per place: Restore, the lane marks, or the next step with its menu | X table, V table |
| Ticket explorer | `ticket-explorer` | Live | X explorer |
| Ticket detail & metadata | `ticket-detail-panel` | Live | W detail, S detail |
| Composer & draft recovery | `use-composer`, staff composer, `customer-new-issue` | Live. A customer answers one question; `composer-validation` makes the topic from the first line. From 1024 px it lies over the chat (`chat-layer`), below that it is a screen of its own | W New issue, W Project switch keeps draft, E draft exploration |
| Conversation & reply | `ticket-conversation` | Live | W customer reply / staff question |
| Status history & activity | `ticket-history`, `ticket-activity` | Live | W history |
| Inbox & unread item | `ticket-inbox` | Live | W inbox |
| Archived Ticket & restore | `ticket-row-action`, `ticket-detail-content` | Live | A archived details, X archives |

## Media & annotations

| Example | Owner | Disposition | Check |
| --- | --- | --- | --- |
| Upload field & file picker | `media-upload` | Live | W draft media, E |
| Upload progress & completion | `ui/progress`, `ticket-composer`, `ticket-reply-form` | Live | W upload cancel/sign-out |
| Camera | `camera-view`, in `chat-camera` (the chat, full or small) and `camera-capture-dialog` (New issue); `lib/camera-session` holds the stream | Live | `camera_session`, `chat-camera`, W camera teardown and focus |
| Image viewer & carousel | `media-viewer`, `media-slides`, `ui/carousel` | Live | A media dialog |
| Video viewer | `media-slides` `VideoSlide` | Live | W video pin |
| Annotation marker & popover | `annotation-overlays` | Live | W pointer pin removal |
| Annotation editor & activity | `annotation-notes`, `annotation-activity` | Live | W annotation edit |
| Photos that are not sent yet | `photo-tray`, `draft-photos` | Live, in the reply box and in New issue. Drag or Alt+Left/Right moves one; a tap opens it large, with notes, "Edit image", a pencil beside its name and, beside the small pictures, "Make first". In New issue the first of several says "First": it stands for the issue in the list | G move and remove, W, `customer-chat` |
| Drop and paste | `lib/file-drop`, `features/tickets/file-drop`, `lib/use-paste` | Live. Every open place shows a sign and says what it takes | `file_drop`, `components`, `composer-sending` |
| Photos on their way | `chat/outgoing-reply`, `chat/outbox`, `lib/local-copies` | Live, customer. They stand in the chat at once, with Cancel and Try again | `outbox`, `composer-sending` |
| A photo that words are about | `chat/quoted-file` | Live, in a message and above the reply box | `customer-chat`, W evidence quotes |

## Dialogs, notifications & states

| Example | Owner | Disposition | Check |
| --- | --- | --- | --- |
| Edit dialog | `ticket-detail-edit`, `ui/dialog` | Live; dialogs return focus to a mounted opener or `[data-dialog-return-focus]` | W edit undo, A focus |
| Confirmation | `ui/confirm`, `ui/alert-dialog` | Live. No browser confirm boxes | W discard after revocation |
| Success notification & Undo | `ui/sonner` `AppToaster`, `operationNotices` | Live. Page color, coloured icon; each Undo bound to its own change; `useCurrentProject` dismisses on Project change | C two independent Undo actions (light, dark); S toast |
| Information, warning & error | `ui/notice`, `AppToaster` + localized callers | Live. Only errors interrupt a screen reader | G, W status announcements |
| Spinner & loading | `ui/loading`, `ui/spinner` | Live | W pending states |
| Empty results & search reset | `ui/empty-state` | Live | W unmatched search / show all |
| Unavailable Project & error recovery | `error-boundary`, `ProjectUnavailable` | Live | W revoked Project |
| Retained draft & retry | `use-composer` | Live | W sign-out waits for cancel |

## Accounts, Projects & operations

| Example | Owner | Disposition | Check |
| --- | --- | --- | --- |
| Staff & customer sign-in | `auth-screens` | Live (simplified gallery sign-in is gallery-only) | W sign-in flows |
| Join, invite & recovery | `auth-screens`, `privacy-notice-link` | Live | W join, recovery |
| Pending access & recovery codes | `PendingIdentityPage`, `RecoveryCodePanel` | Live; codes stay masked by the existing flow and are redacted from evidence | W recovery code |
| Account settings | `account-dialogs` | Live | W account dialog |
| Create Project | `NewProjectDialog` | Live; reachable only for an Owner with legacy tools | C Create Project distinct action |
| Members, team & invitations | `project-controls`, `account-dialogs` | Live; Owner edits, Staff view | W team dialog |
| Assignment & availability | `ticket-assignment`, `routing-workspace` | Live | R routing |
| Routing fields & local rules | `ticket-routing-fields`, `routing-settings` | Live | R rules |
| Routing suggestions & review | `routing-suggestions` | Live | R review |
| Operations health & retry | `staff-health` | Live; requeue confirmation kept | W, A operations health |
| Agent connection | `connect-t3-code`, `ticket-key-form` | Live; a new key is shown once | W T3 settings, `ticket-key.test.ts` |

Gallery-only overall: the three-step wizard illustration, generic unmounted
number/range editors, sample data, synthetic action menus, simplified sign-in,
sample media, demo language text and the preview Flat/Glass and Light/Dark
controls.

## Access gates kept in the staff menu

New Project: Owner and `legacyToolsEnabled`. Team: Owner. Members: a current
Project (editing Owner-only inside the dialog). Health: `legacyToolsEnabled`.
Routing trigger: `current && routingAvailable`; its dialog `project && routing`.
T3: `t3Available`. The customer menu holds only account, language and sign-out.
