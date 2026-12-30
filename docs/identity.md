# Named identity (Phase 1)

Staff and customers sign in with Clerk. Staff are admitted only by invitation.
Customers join a Project with a single-use invitation, then choose a username and
display name. Username and password sign-in and the saved recovery code appear in
the app only in the local fixture flow. The shared staff password, public email signup and raw
session tokens are gone. The [staff plan](architecture/t3code-phase1/01-staff-accounts.html), [customer plan](architecture/t3code-phase1/02-customer-accounts.html) and [design audit](architecture/t3code-phase1/audit.html) record the decisions.

## Pinned versions

| Package | Version |
| --- | --- |
| `convex` | 1.49.0 (Auth 2.0.0 requires ^1.48.0) |
| `@convex-dev/auth` | 2.0.0 (core, `password`, `username`, `google` components) |
| `convex-test` | 0.0.71 |
| Local backend | `precompiled-2026-11-16-80befbc` |

`bindMethod` is an internal Auth 2.0.0 API. Type checking uses the package's
`convex-auth-internal-types` export condition (see `customConditions` in the
tsconfigs). The package registration adapter in `convex/functions.ts` checks the mutation kind and callable handler before binding password admission, Clerk start or refresh.

On an Auth upgrade:

1. Compare the [password patch](../patches/@convex-dev__auth@2.0.0.patch) with the new upstream password component. Check which upstream methods cover attempt reservation, one-time hash verification, version-checked admission, counter expiry and password replacement. The patch includes compiled JavaScript and both declaration exports alongside the TypeScript source.
2. Run `pnpm test:convex tests/convex/identity.test.ts tests/convex/identity-restore.test.ts tests/convex/pilot-boundaries.test.ts` for admission rollback, concurrent password verification, recovery and expiry. Run both TypeScript checkers to exercise the package declarations.
3. Run the [disposable seed and smoke](ticket-cli.md) and `pnpm test:browser` against the installed package. The smoke exercises real Argon2 and signed sessions; the browser covers invitation, recovery and sign-in. Keep the real Clerk round trip in the release evidence.

## How a session becomes access

1. A sign-in completion (Clerk ticket redemption, username/password, the local
   test provider) mints a Convex Auth session **and** inserts a
   `sessionAdmissions` row in the same mutation. The row binds the core session
   ID (the JWT `sub`), the auth user, the principal and its credential
   generation. `authMethodMutation` in `convex/functions.ts` refuses to return a
   completed sign-in unless that row exists for the minted session, so a failed
   admission rolls back the session too.
2. Every protected call (`actorQuery`, `staffMutation`, `ownerMutation`, …)
   resolves the verified JWT subject through the core (`getSession`) and checks
   the admission: same user, not revoked, principal active, generation equal.
   Any mismatch is `SESSION_EXPIRED`. Refresh rotates tokens but never creates or
   changes an admission.
3. Disable, re-enable and recovery advance the principal's `generation` and
   `validAfter`, revoke the user's live core sessions and mark their corresponding admissions revoked. Ended sessions have no authority; their admission IDs remain available for historical Ticket attribution.
   Re-enabling restores nothing: a fresh sign-in is required. A Clerk flow that
   started before the last transition is refused (`ACCESS_UNAVAILABLE`).
4. Clerk start records a one-use flow (state digest, start time); completion
   requires that unconsumed flow. A first Clerk sign-in creates a **pending**
   identity that can only read and accept a staff invitation.

**Coming back.** For customers only, the tab also keeps the last viewer,
Projects, issue lists and unread marks in `sessionStorage`, beside its session
(`src/lib/last-seen.ts`). A reload shows them until the server answers, usually
well under a second. They grant nothing: every read and change is still checked
as above. Signing out, a session that ended, a closed tab and a new build all
drop them. A customer whose access was just removed can therefore see the list
this tab already showed them for that moment, and then the sign-in page.

**Words not sent yet.** For customers and staff, the tab keeps the text of each
unsent reply in `sessionStorage`, by person and Ticket
(`src/features/tickets/saved-replies.ts`), with what it quotes and links to. A
reload brings it back; files are not kept, only how many there were. Sending or
emptying the box removes it, signing out removes all of it, and when another
person signs in, the words of others are deleted first. A session that ends by
itself keeps them for the same person.

## Who may read a Ticket

A **customer** (`businesses`, not tied to one Project) is whoever the work is for. The
people who sign in for it are rows of `customers`; each belongs to exactly one. Staff
read every Ticket. For everybody else one rule decides, in `convex/authz.ts`
(`canReadTicket`) and with the Project in `readableTicket`:

> A person reads and answers a Ticket when it belongs to their customer **now**, they
> are a member of its Project, and it is not Restricted. A Restricted Ticket is open
> only to its own person (`tickets.ownerCustomerId`), while it is still their customer's.

- **It is asked at every read.** The person's customer comes from their live row with
  each call and is stored in no session, list or alert. Moving somebody, disabling them,
  removing them from a Project, changing a Ticket's customer or making it Restricted
  works from the next read on, everywhere: lists, search, one Ticket, files, pages,
  questions, chat, alerts, the monthly report and the archive.
- **Its own person** is who it came from or is for. A Ticket can have a customer and no
  person; then nobody on their side reads it while it is Restricted. The person always
  belongs to the Ticket's customer when it is set. If they are moved later, the Ticket
  stays with the customer they left, and they stop reading it, Restricted or not.
- **What colleagues may do.** Reply, answer questions, say "fixed" or "not yet", change
  the text, archive, and bring back what any of them archived. When two of them answer the
  same questions at once, the second reads the first answer before theirs takes its place
  (`ASK_ANSWERED`).
- **Money stays with the Ticket's own person** (`priceRule` in `convex/domain/ask_price.ts`,
  `PRICE_OWN_PERSON`). Any answer to a question that names an amount in its title, its words,
  a choice or the words of an example (not in the code of one), whoever sent it, also from a
  step. On a page with a price, the yes to `start`, and any answer when the page has no `start`,
  because nobody can tell which one agrees. Every answer to the price question of a
  [Request](requests.md). With no own person, or one who can no longer open the Ticket, staff
  choose one first.
- **Alerts** go to its own person and to everybody of the customer who wrote on it
  (`tickets.writers`). With no own person, to all people of the customer in that Project.
- **Names.** People of one customer see each other's names on messages, answers and Tickets.
  Of anybody else they learn only that it was somebody else: a person who has moved away, one
  of the customer the Ticket had before, or whoever wrote in a LINE group. The server sends an
  empty name for them (`NOBODY_NAMED`) and the screens show "Someone else", never "You". Nobody
  outside the team learns the name of another customer, or that a Ticket had one: the history
  leaves those changes out for them. `tickets.senderId` keeps who sent the first words.
- **Undo of a customer change** gives the Ticket back without asking, so only while nobody wrote,
  answered, added or changed anything on it since (`saidSince`). After that it is refused
  (`CUSTOMER_UNDO_UNAVAILABLE_SAID`) and staff change the customer as usual, which asks first.
- **A LINE chat** belongs to a customer too, and counts as one of its people when staff
  choose one. It hears about Tickets that are linked to it, belong to its customer and
  are not Restricted. See [LINE bots](line-bots.md).
- **Lists.** A colleague's Restricted Ticket is left out of the page that would hold it,
  so a page can be short or empty while there is more; the app keeps loading. The other
  way, a field on the Ticket that says who may read it, would be a second copy of the
  rule that somebody has to keep right in every place that changes one of its parts.
- **A missing value opens nothing.** While a Ticket or a person has no customer yet, only
  its own person reads it, as before there were customers (`belongsTo`).

`customerActor` is the only way to build a customer for these checks; the type refuses
one without its `businessId`.

### Every place that asks

Whoever adds a place where a customer reads or hears something of a Ticket asks `readableTicket`
(or `chatMaySee` for a LINE chat) there, at the moment it is shown or sent, and adds a row here.

| Place | What it does |
| --- | --- |
| The rule, `convex/authz.ts` | Same customer reads; Restricted, only its own person. While either side has no customer yet, only the person reads |
| Lists | Read by customer. A colleague's Restricted Ticket is left out, so a page can be short and the app loads on |
| Search | Filters by customer on the index, and asks the rule before a match counts |
| One Ticket, the marks on its pictures, its steps and history | Ask the rule, and that the Project is active and the person is a member. Customers do not see changes of customer in the history |
| Files | Ask the rule for the person signed in. The media Worker remembers a yes for one minute |
| Pages | Ask the rule when opened and again for each request of the address, with the person as they are then. Sharing with the customer needs a customer |
| A page opened from Guides (`pageFor` in `convex/guides.ts`) | A page of a Ticket asks the rule and opens through the same address as above. A page that anyone with the link may open is shown to everybody of the Project (`openSharedPage`), and its address ends when it is no longer shared that way. Nothing of a Restricted, archived or priced one, also not for its own person |
| Questions | Anybody of the customer reads and answers. Money: only the own person, see above |
| Chat | Asks the rule to read and to send |
| Alerts in the app | Go to the own person and to those who wrote, if they may still read; with no own person, to all active people of the customer in that Project. Asked again when the alerts are listed and opened |
| The customer's archive | By customer, and only what the customer's side archived |
| Monthly report | One for each customer, Project and month. A line whose Ticket is Restricted, archived or another customer's now is hidden; the numbers stay |
| LINE: news, answers to "status", files, closing by a tap | Only Tickets that are linked to that chat, active, not Restricted, and of the chat's customer (`chatMaySee`). Asked when the message goes out and at each tap |
| LINE: suggestions for staff, and replies that wait or are tried again | Ask `chatMaySee` when staff approve and when the reply is sent, not only when it was written (`linkedTicket`, `currentReplyDestination`) |
| LINE: what the bot does by itself | Needs the chat's person to be active, of the chat's customer and in the Project |
| LINE: pictures anyone with the address can open | Ask `chatMaySee` at every look, so they also close when the group itself gets another customer. A change of the Ticket's customer removes the files, unless it is then of that group's customer |
| Creating a Ticket | A customer cannot say who it is for (`STAFF_ONLY`). A person of another customer is refused |
| Command line, SDK, MCP and Ticket keys | Staff only. A key finds only the customers of its own Project. A name of more than one customer, their own or a person's, is unclear |
| [Team notes](ticket-cli.md#team-notes) | Staff only, also for a colleague: no customer function can reach them, and every answer is the same with and without one. They hang on the Ticket and stay with it when it or its person goes to another customer. A note is nothing that was said, so it ends no Undo and keeps no Ticket back |
| [News in the app](news-and-versions.md) | Has nothing of a Ticket in it. `newsIsFor` decides who it is for: everybody of the Project, or the people of chosen customers, asked by the reader's customer as it is now. What a version fixed is a staff list; a customer reads a version only on their own Ticket or monthly report |
| [Shared problems](shared-problems.md) | Staff only: no customer function reads them, so no customer learns that another has the same problem. A "for all" is one send per Ticket through the operation staff use by hand: as each goes out it asks again who the Ticket is for, whether it is Restricted and whether its Project is open, and its LINE news asks `chatMaySee` |
| Notifications on staff phones | Staff only. A Restricted Ticket shows its reference and nothing else |

### Rows from before

Run `businesses:backfill '{}'` once with the deployment's operator (locally:
`pnpm convex:local run businesses:backfill '{}'`), **straight after the server is updated and
before the app goes out**. Until it has run, the Customers window is empty, and with it the
place where the Owner disables somebody or turns them on again. Everything customers do works
the same before, during and after it.

[`ticket_queue:backfill`](ticket-cli.md#today-and-the-lists) runs at the same moment, in either order.

It makes one customer for each person, named after them, and sets it on their Tickets, LINE
chats and reports. It goes on by itself in small steps and can be run again. The person gets
their customer in the same transaction that finds nothing of theirs left, so nothing opens or
closes on the way.

### Moving people

The Owner moves a person on the customer's page. Use that after the backfill to bring several
people of one customer together. What they sent stays with the customer they leave, unless the
Owner says that it goes along. The window says before that what stays all the same:

- **Tickets on which somebody else of the old customer wrote, answered or changed something**
  (`othersSaid`), with their number. Those words were not for the new customer. Staff can still
  give one Ticket to it by hand.
- **Monthly reports that were sent.** They were written about the old customer. When its only
  person is moved, nobody on the customer's side opens them any more, and staff still do.
- **The LINE chat**, when their Tickets stay. It then has nobody who acts for it until staff
  choose somebody in the LINE settings, which say so.

Bringing Tickets along goes in small steps. Until it is done, a second move of the same person
is refused (`CUSTOMER_MOVE_RUNNING`), so that no Tickets end up with two customers. One that made
no progress for ten minutes no longer counts, and a step of it that runs after all does nothing:
each step carries the mark that it left on the person (`movingSince`).

An invitation link never moves anybody: used by a person who has another customer, it fails.

## Interface for peers (assignment, inbox, routing, T3 doctor)

Use these; do not add token arguments or read identity tables directly for
authorization.

- **Protected handler context.** Every policy constructor in `convex/functions.ts`
  gives `ctx.actor` and `ctx.session`:
  - staff: `{ role: "staff", staffId: Id<"staff">, staffRole: "owner" | "staff" }`
  - customer: `{ role: "customer", customerId: Id<"customers">, businessId: Id<"businesses"> | undefined }`,
    with the business as it is now ([the rule](#who-may-read-a-ticket))
  - `ctx.session._id` is the `sessionAdmissions` ID, a non-secret credential
    reference for audit rows.
- **Policies.** `actorQuery/Mutation`, `staffQuery/Mutation`,
  `customerQuery/Mutation`, and `ownerQuery/Mutation` (team, Projects,
  membership, routing policy, Operations repair). Staff have global Project
  visibility in this pilot.
- **Named staff.** `identity:listStaffDirectory` (staff only) returns active
  staff `{ staffId, name, role }`, sorted by name. Use `staffId` as the durable
  assignee/recipient key.
- **Customers.** `tickets.businessId`, `tickets.ownerCustomerId`, `projectMembers.customerId`, `businesses` (`name`) and
  `customers` (`username`, `displayName`, `status`, `businessId`). Disabling a customer revokes their sessions and suspends saved-code recovery. Re-enabling permits a fresh sign-in or use of the previously saved code. Reconciliation into the first pilot epoch clears the previous code and requires confirmation of its replacement before Ticket access or Project joining.
- **Attribution.** `actorFields(actor)` stamps `actorRole`, `actorCustomerId`
  and now `actorStaffId` on events, receipts and upload intents. Create and
  attach receipts and upload intents are scoped to the individual staff member,
  so one staff member cannot adopt another's request ID.
- **Viewer.** `identity:viewer` returns the browser principal or `null`.

## People in LINE

A tap in an approved LINE chat acts for the person of the customer that staff chose for
the chat. Whoever taps gets a `sessionAdmissions` row (`method: "line"`) for that chat and person, so staff
see who it was in the history. As with a Ticket key, Convex Auth has no such
session, so it cannot sign in. See [LINE bots](line-bots.md#news-in-the-chat).

## Ticket keys

A Ticket key lets an agent act for one staff member in one Project without a
browser session. Setup and use are in
[ticket-cli.md](ticket-cli.md#ticket-keys); the T3 Code connection key, which opens
no Tickets, is in [t3-connection.md](t3-connection.md).

- **One key system.** Both kinds are rows of `t3DoctorKeys`, told apart by
  `audience`. The audience is part of the stored digest, so neither kind works as
  the other. They share issuing by emailed code, expiry, rotation, revocation and
  the limit of three active keys per person.
- **Storage.** The key is shown once. The table holds a public selector and an
  HMAC-SHA-256 digest keyed by `T3_DOCTOR_EPOCH`, never the key.
- **Check.** `requireTicketKey` runs in the same transaction as the work, so
  nothing is cached. The key must match, be unexpired and unrevoked, belong to this
  deployment and the current `T3_DOCTOR_EPOCH`, and its holder must be active at
  the same `generation` and pilot epoch. Its Project must be active. Every failure
  is the same `401 KEY_REJECTED`.
- **Limits.** `permission` is `read` or `change`. Calls run as `staffRole: "staff"`
  even when the holder is an Owner, and `ctx.onlyProjectId` limits the agent
  operations to the key's Project.
- **Attribution.** Each key has its own `sessionAdmissions` row (`method: "key"`),
  written once when it is issued. Ticket events, assignment events and messages
  store it as their session, and staff see the key's name in the history, the
  assignment history and the conversation. Customers never do. Convex Auth has no such
  session, so it cannot sign in.
- **Doors.** `POST /v1/agent` (CLI and SDK) and `POST /mcp` accept the key only in
  the `Authorization` header, refuse query strings and unknown origins, and call
  the internal functions in `convex/ticket_keys.ts`.

## Endpoint inventory

`scripts/check-arch.ts` pins every public registration to its policy
(`PUBLIC_REGISTRATIONS`); the policy test fails on an extra, missing or
relabelled export. Purpose-labelled entry points:

| Export | Policy |
| --- | --- |
| `auth:refreshSession`, `auth:signOut`, `auth:isAuthenticated` | pinned core, by purpose |
| `auth:startSignInWithClerk` | stock start + one-use flow record |
| `auth:completeSignInWithClerk` | stock ticket redemption + flow check + admission |
| `auth:signInWithPassword` | action with one invalid-credentials response and transactional session admission |
| `auth:signUpWithInvitation` | invite, username, password, customer, membership and recovery-enrollment admission in one mutation |
| `auth:changePassword` | live customer session + current password; revokes other sessions |
| `auth:recoverWithCode` | saved code; resets password, consumes code, advances generation, revokes all sessions |
| `auth:signInLocalFixture` | disposable loopback backend with `LOCAL_FIXTURES_ENABLED` only |
| `identity:viewer`, `identity:previewCustomerInvitation` | public read (never consumes) |
| `identity:previewStaffInvitation`, `identity:acceptStaffInvitation` | pending Clerk identity only |
| `identity:sendChallengeCode` | identity sender; the internal mutation checks the live session and caps issuance across purposes and sessions for the principal and mailbox |
| `uploads:recordUploadedFile` | staff JWT **or** callback credential; mixed credentials refused |

The sign-in action reserves one verification attempt for the normalized username
in a private mutation. Unrecognized accounts also spend a shared attempt.
After the reservation commits, the password component performs the appropriate
Argon2 check in an action. For a successful match, a final mutation rechecks
the credential version, account binding, status, generation and pilot epoch
before creating the session and its admission together. Saved-code recovery
uses a separate proof and can proceed when password attempts are exhausted.

The staff invitation stays in the originating browser tab during the Clerk redirect. The server accepts only the clean staff login, invitation, and root return paths on approved origins.

The Clerk callback (`/oauth/clerk/callback`) and the deployment JWKS are
component- and platform-owned routes mounted from `convex/convex.config.ts`.

## Deployment settings (live setup stays gated)

None of these are set on any shared deployment by this change.

| Setting | Purpose |
| --- | --- |
| `CLERK_ISSUER_URL` | HTTPS Frontend API origin for the selected Clerk instance. |
| `CLERK_OAUTH_CLIENT_ID`, `CLERK_OAUTH_CLIENT_SECRET` | Clerk OAuth client (required by `convex.config.ts`). Register `<site-url>/oauth/clerk/callback`. |
| `AUTH_REDIRECT_ORIGINS` | Comma-separated exact app origins (and `http://127.0.0.1:4271` for the CLI). Default `http://localhost:5173`. |
| `IDENTITY_SENDER=resend`, `RESEND_IDENTITY_API_KEY`, `IDENTITY_SENDER_FROM` | Restricted identity sender for invitation and action codes. Unset pauses staff invitations and sensitive staff changes (`IDENTITY_SENDER_UNAVAILABLE`). |
| `IDENTITY_CODE_KEY` | ≥32-character key for the keyed digest of 8-digit codes. |
| `TICKET_KEYS_ENABLED=true`, `T3_DOCTOR_EPOCH` | Switch on [Ticket keys](#ticket-keys). The second is 64 lowercase hex characters; replacing it ends every key. |
| `OWNER_BOOTSTRAP_GOOGLE_SUBJECT` | Exact issuer-qualified Clerk subject of the first Owner, as shown by the pending identity. |

The disposable local backend gets inert Clerk placeholders from
`pnpm agent:setup` (`scripts/local-identity-env.mjs`); Clerk sign-in cannot
work there, and the local test provider stands in.

## Runbooks

**First Owner.** The Owner signs in with Clerk (they land on "not on the team").
The operator lists pending identities with
`pnpm convex:local run identity:listPendingIdentities` (on a real deployment,
the equivalent internal call under the deployment operator), verifies the subject
and email out of band, sets `OWNER_BOOTSTRAP_GOOGLE_SUBJECT`, then runs
`identity:bootstrapOwner '{"googleSubject":"…"}'`. It refuses once any staff row
exists. The Owner signs in again to get staff authority. Enroll a second Owner
before general rollout. The last active Owner with a current-epoch Clerk binding cannot be demoted, disabled or revoked. Development reset bootstraps the Owner after clearing the store. The disposable rehearsal uses an internal loopback fixture for the first sign-in. [Reset procedure](dev-reset.md#owner-bootstrap-after-clearing)

**Staff.** In Team, the Owner enters the exact email and role, then confirms
creation with a fresh code from their own mailbox. Reissue needs its own code
for the selected invitation. These codes expire after five minutes. Five
requests within 15 minutes pause further requests for that principal and
mailbox for 15 minutes. The link
`/staff/invite#invite=…` is shown once; deliver it yourself. The invitee signs in
with Clerk using exactly the invited verified address, requests a code to that
mailbox, enters it, then signs in again. Owners reissue or revoke pending
invitations, and change role or access with an emailed code bound to that exact
change. Team also supports [Clerk account replacement and revocation](identity-recovery.md#staff-google-binding-changes).

**Customers.** Owner → Manage Project → Customers → Invite a person
(`/customer/join#invite=…`, single use, 14 days, transferable until redeemed). A link
made on a customer's page adds to that customer's people; one that names no customer makes a
new one with the person's name.
Opening it never consumes it. New customers sign in through Clerk, then redeem the invitation with a username and display name. Clerk manages their account recovery. In the local password fixture flow, a new person chooses a username (3–32 ASCII, shown
lowercased before submit), a Thai or English display name and a 15–100 code point
password, then generates, saves and confirms a recovery code before opening
Tickets. Returning customers can sign in from the invitation and are sent back
to Join. The browser keeps the invitation in memory through password sign-in and
saved-code recovery. The Clerk redirect reloads the page, so only for that round
trip the invitation waits in the tab's session storage (as the staff invitation
does); returning to the join flow takes and removes it, and leaving the flow
discards it. Joining opens the joined Project. A signed-in customer adds the
Project to their account. A completed Join
can be retried by the same customer with current membership while the invitation
and Project remain in the active release. A staff or pending session can sign
out from Join to switch accounts.

**Recovery.** People who sign in with Clerk recover their account there. The rest
of this section is the local password fixture flow.
`/customer/recover`: username, saved code, new password. Every
session is revoked, the code is consumed and the customer signs in and saves a
new code. Rejected proofs have the same response for any username. Saved-code
proof stays available while failure budgets are exhausted. A successful reset
clears that username's recovery and password verification throttles. Losing both
password and code requires a new invitation and a separate account. Earlier
Tickets stay with the original account. Assisted recovery is deferred by the plan.

## Verification

```bash
pnpm agent:setup                                  # local backend + placeholders
pnpm convex:local env set LOCAL_FIXTURES_ENABLED true
pnpm convex:local env set IDENTITY_SENDER local
pnpm convex:local env set IDENTITY_CODE_KEY local-only-identity-code-key-0123456789abcdef
pnpm convex:local run local_smoke:run '{}'        # real argon2id, JWT signing, Clerk route
pnpm test:convex tests/convex/identity.test.ts
```

`local_smoke:run` on the disposable backend proves: seeded admission and roles,
real username/password sign-in with admission, wrong password issues no session,
the stock Clerk start serves the component callback route and records the flow,
an unknown Clerk ticket admits nothing, and a live disable denies the open
session on its next call. `tests/convex/identity.test.ts` covers enrollment
atomicity and rollback, the password policy (14/15/100/101 code points, Thai,
emoji, NFC), masked sign-in and per-account throttling, disable/re-enable and
refresh denial, forced admission failure rollback, recovery (single winner under
concurrency, failed reset leaves state intact, disabled customer), password
change, staff invitation mailbox proof, Clerk flow timing across
disable/re-enable, last-Owner protection, intent-bound proof replay and Owner
bootstrap.

convex-test cannot load the argon2id WASM (stubbed in
`tests/convex/fixtures/argon2-stub.ts`) or route component `httpPrefix`
callbacks; both run for real in `local_smoke:run`.

## Implementation evidence and release checks

The automated browser suite exercises invitation, sign-in and recovery. The pinned password component performs bounded dummy verification and clears its per-account throttle after recovery. The shared pilot boundary enforces text-only Tickets. Two-operator restore replacement and Clerk binding changes preserve the durable principal. [Account recovery](identity-recovery.md) · [Pilot controls](named-pilot-operations.md)

A real Clerk redirect, restricted staff identity email delivery, manual VoiceOver/NVDA and zoom checks, and unaided Thai-user sessions still require release evidence.

An authorized development reset bootstraps a new Owner after clearing the store and uses a fresh session for seeding. A reset interrupted after clearing can resume in its own run directory. [Bootstrap and resume](dev-reset.md#owner-bootstrap-after-clearing)

## Business customer invitations

Before inviting a real customer, the Owner verifies through the existing business relationship that the recipient represents the business and is at least 20, and shares the approved privacy notice. Each newly issued invitation records the confirmation, issuing Owner, Project and issue time. An unused invitation from before this check must be replaced. The app collects no birth date or identity document for this check.

Configure `VITE_PILOT_PRIVACY_NOTICE_TH` and `VITE_PILOT_PRIVACY_NOTICE_EN` with the controller-approved HTTPS pages before building the pilot frontend. The notices are `public/privacy/th.html` and `public/privacy/en.html`, so each published app serves its own at `/privacy/th` and `/privacy/en`; change both together. Select Thai and English on the deployed sign-in and invitation pages, open each notice, and include the URLs and evidence in the privacy release approval. Links open without forwarding the invitation page as a referrer.
