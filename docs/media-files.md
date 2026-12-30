# Photos, videos and the app at Cloudflare

Photos and videos of Tickets, and screenshots from LINE, are in one private Cloudflare R2
bucket. A small program at Cloudflare, the **app Worker** (`workers/app/`), is the only door
to it and also serves the app itself. Nothing in the bucket has a public address, except the
[copies chosen for a LINE group](#open-pictures-for-line-groups). Pages have
a Worker and a bucket of their own, on another domain: [page-files.md](page-files.md).

```
Browser or CLI -> app Worker -> R2
                    | "may this person read this Ticket?", remembers a yes for 60 s
                    v
                  Convex
```

**Convex decides who may send and who may see.** The Worker keeps no list. It checks
signatures and asks Convex.

## Sending

1. Convex makes an upload (`uploads:createUploadIntent`). Every file gets a random name of
   32 characters and a **grant**: name, size, type and an end time, signed.
2. The sender makes the photo smaller (at most 1920 px on its longest side) and a small picture of it
   (short side 320 px, about 13 KB).
3. Both go straight to the Worker. It looks at the bytes: a file that is not what its grant
   says is refused. It checks the structure of a picture and the start of a video, and does
   not decode them. A name is written once and never changed.
4. The answer is a **receipt**, which only the Worker can make. Creating the Ticket or the
   reply with it attaches the file.

| Address | What it does |
| --- | --- |
| `PUT /u/{key}` | A photo, or a video up to 8 MiB |
| `PUT /u/{key}/small` | The small picture |
| `POST /u/{key}/pieces`, `PUT …/pieces/{n}`, `POST …/finish` | A longer video, 8 MiB at a time |
| `GET /u/{key}` | The receipt again, after a lost answer |

A long video has one upload, written down beside it as `upload`, so a second one can never
replace what people have seen. An upload lives 60 minutes. One person can have 40 unused
uploads and 1 GiB an hour.

## Looking

`/m/{session}.{ticket}.{signature}/{key}/{file or small}` is made by Convex for one signed-in
person and one Ticket. It has no end time, so the browser can keep the photo for 7 days.

| Moment | What happens |
| --- | --- |
| Someone opens it | The Worker asks Convex and reads R2 at the same time |
| Within the next minute | The same person opens more photos of this Ticket without asking |
| The person signs out or loses the Ticket | It stops within a minute. What this browser already keeps stays there |
| Someone else has the address | It works only as long as the first person's session. Treat it as private |
| Convex does not answer | The photo stays closed (503). The photo viewer offers to try again |

Only the reader's own browser keeps a copy. Cloudflare's shared cache is not used.

## Open pictures for LINE groups

The one thing anyone can read without signing in: copies that somebody chose for a LINE group
([which, and when they stop](line-bots.md#pictures-guides-and-prices)). They are named
`chat/{32 random hex digits}`. Convex sends them as a signed `PUT /files/chat/{name}`, and the
Worker takes only a JPEG of at most 1024 px and 1 MB.

`GET /v1/chat-picture/{name}.jpg` is the public address. Before sending the file the Worker asks
Convex (`GET /v1/chat-pictures/{name}`, signed) whether it may still be seen. Everything unknown,
taken back or removed is a 404, other methods are refused, and it is cached for 10 minutes at most.

## Screenshots from LINE

They are named `line/{32 characters}`. The app sends the staff member's sign-in to
`/l/{media}?revision=`, and Convex checks the person, the message and the Project for every
look. No copy is kept. A name is written on the row before the bytes are sent, so a crash
never leaves a file nobody knows about.

## Removing

A mutation cannot reach R2, so files are removed by jobs, in lists of names (`DELETE /files`,
signed). They wait for `MEDIA_CLEANUP_ENABLED=true`. Until then everything stays. Pieces of an
unfinished video are removed by a rule of the bucket after a day.

## Settings and code

- `MEDIA_FILES_SECRET` is the same in Convex and in the Worker, at least 32 characters.
  There are no R2 keys.
- `shared/media-pass.ts` makes and checks grants, receipts and addresses on both sides.
  `shared/signing.ts` signs. `shared/send-media.ts` sends, for the browser and the CLI.
- `convex/domain/media_files.ts` is the only Convex module that talks to the Worker.
- Files of the build are served by Cloudflare with the headers in `public/_headers`. Every
  other address is the start page. A missing file is a plain 404, never the start page.

## On this computer

`pnpm dev` starts the Worker with a bucket in `.wrangler/state` and gives Convex
`MEDIA_FILES_URL` and `MEDIA_FILES_SECRET`. Vite passes `/m`, `/u` and `/l` on to it. No
Cloudflare account is used.

```bash
pnpm test:one tests/app_worker.test.ts      # Cloudflare's own engine, no account
pnpm convex:local run local_smoke:media     # who owns which upload; `pnpm dev` must not run
```

## At Cloudflare

| | Development | Live |
| --- | --- | --- |
| Worker | `track-trace-app-dev` | `track-trace-app` (`--env production`) |
| Bucket | `track-trace-media-dev` | `track-trace-media` |
| Settings of the Worker | `MEDIA_FILES_SECRET` (secret), `CONVEX_SITE_URL` | Its own |
| Settings in Convex | `MEDIA_FILES_URL`, `MEDIA_FILES_SECRET`, `TICKET_APP_ORIGINS` | Its own |

The account also holds buckets of other live projects. Touch only names that start with
`track-trace-`. Only a person with the Cloudflare key deploys. Merging to `main` publishes
nothing.

```bash
VITE_PILOT_PRIVACY_NOTICE_TH=https://<app address>/privacy/th VITE_PILOT_PRIVACY_NOTICE_EN=https://<app address>/privacy/en \
  VITE_CONVEX_URL=https://<deployment>.convex.cloud pnpm deploy:app --var CONVEX_SITE_URL:https://<deployment>.convex.site
pnpm exec wrangler secret put MEDIA_FILES_SECRET --config workers/app/wrangler.jsonc
pnpm exec wrangler r2 bucket lifecycle add track-trace-media-dev unfinished-pieces --abort-multipart-days 1
```

For the live app add `--env production` to the first two and use its own bucket. `pnpm deploy:app`
makes a new build first and stops when the backend does not answer or a privacy notice address
is missing. Never deploy a `dist` that something else made: checks and tests write there too. Deploy Convex first:
an older Convex does not know the questions the Worker asks.
