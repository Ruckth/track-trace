# Notifications on staff phones

Staff turn them on for the device in their hand: **Ticket inbox → Notification
settings → Notifications on this device**. It is standard Web Push with our own
keys; the only others involved are the push services of the browsers themselves.

## Setting it up

```bash
pnpm push:keys
```

prints a new pair and the three Convex environment variables to set:
`WEB_PUSH_PUBLIC_KEY`, `WEB_PUSH_PRIVATE_KEY` and `WEB_PUSH_SUBJECT` (a
`mailto:` or `https:` address the push services may write to). Without all three
the switch does not appear and nothing is sent. Keep the pair: with a new one
every device has to be turned on again.

`public/sw.js`, `public/manifest.webmanifest` and the icons are part of the app
build, so the app has to be published for phones to use them.

## What is sent

- Every new row of the staff inbox for a person with a device is one push. A
  category that is off has no rows, so no pushes.
- It goes 10 seconds after the change is saved. Everything is checked again just
  before sending: an undo, a reassignment, a row already read, an archived Ticket
  or a removed device sends nothing.
- Being named with `@` in a team note is a kind of its own, with its own switch. Its
  push opens the note and holds none of the note's words.
- Text: reference and title, then the kind, in the language that browser shows the
  app in. A Restricted Ticket shows its reference only. Never a customer's words.
- From 21:00 to 8:00 in Bangkok nothing is pushed. At 8:00 what came in the night,
  is unread and still matters goes as one push for each Ticket. A push or a retry
  from the day that meets the night also waits for 8:00.
- A push service that is busy or out of reach is tried again after 30 seconds and
  5 minutes. An address it calls gone (404 or 410) is deleted.

## When they stop

- **Sign out** ends them in that browser, also when an earlier sign-in turned them
  on: the device is removed and the browser drops its address. Turn them on again
  after the next sign-in.
- Somebody else who signs in as staff in that browser ends them when the workspace
  loads. A customer who signs in there does not.
- Being disabled, an ended sign-in or removing the device stops them at once.
- **A phone or browser that was only closed, not signed out, keeps getting them for
  up to 30 days**, until that sign-in runs out. To end that from another device:
  sign in, open **Ticket inbox → Notification settings → Your devices** and remove
  it. Disabling the person ends all of theirs.
- After a sign-in ran out, signing in again in the same browser carries them on.

The service worker only shows the notification and opens its Ticket on a tap, in an
open tab when there is one. It caches nothing and has no fetch handler.

Only the addresses of the known push services are accepted
(`shared/push-endpoint.ts`): Google, Apple, Mozilla and Windows. A browser with
another one needs a line there.

## A Ticket nobody takes

A Ticket still New with no person after 2 working hours alerts the intake team once
more, and after one working day (9 working hours) the Owners. Working hours are in
`shared/working-hours.ts`. The hourly reminders send both, so they can be up to an
hour later. They count from when the Ticket came in, cover Tickets of the last 14
days, stop when somebody takes it or changes its status, and follow the person's
reminders setting. Restricted and held Tickets are included, archived ones not.

## Prices of a Request

A written price with no Owner's OK alerts the Owners. **Change** alerts whoever
wrote the price. Neither names the amount. Both follow the person's reminders
setting, and go away once answered. See [Requests](requests.md).

## On this computer

`pnpm convex:local env set` the three names, then turn it on in the app. Night is
skipped only with `LOCAL_FIXTURES_ENABLED` and `WEB_PUSH_LOCAL_ANY_HOUR=true`, which
the browser test sets. The test (`tests/browser/push.test.ts`) plays the push
service with a server on this computer.

## Trying it on a real phone

Needs a published app with the keys set, and a second person or a second browser
to make news.

1. Android, Chrome: sign in as staff, open the Ticket inbox, open **Notification
   settings**, switch on, allow. The device appears under **Your devices**.
2. iPhone (iOS 16.4 or later), Safari: open the app, tap Share, **Add to Home
   Screen**. Open it from the Home Screen, sign in as staff, then as in step 1.
   Check that Google sign-in comes back into the Home Screen app.
3. Lock the phone. Have a Ticket assigned to you from elsewhere. Within half a
   minute the notification shows reference, title and "Assigned to you".
4. Tap it: the app opens on that Ticket. With the app already open, it moves to the
   Ticket without loading again.
5. Make a Ticket Restricted and reply on it as its customer: only the reference shows.
6. Switch the app to Thai: the next push is in Thai.
7. Between 21:00 and 8:00, make news and leave it unread: nothing until 8:00.
8. Turn it on, close the app without signing out, open it, sign in, press Sign
   out, make news: nothing arrives.
