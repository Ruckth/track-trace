# Files of template pages

The files of a template page (its HTML and pictures) are in a private Cloudflare R2
bucket. A small program at Cloudflare, the **page Worker** (`workers/pages/`), is the
only door to it. Nothing in the bucket has a public address. HTML pages from
`page publish` stay in Convex, as described in [ticket-cli.md](ticket-cli.md#hosted-pages).

```
Reader -> page Worker -> R2
              | asks when the pass has ended, remembers 60 s
              v
            Convex: may this address open?
```

**Convex decides who may open a page.** The Worker keeps no list and knows nothing
about Tickets.

| Moment | What happens |
| --- | --- |
| Convex gives an address | `/p/{key}.{pass}.{signature}/index.html`. The pass names the folder, who may frame the page, and ends after 60 s |
| First minute | The Worker checks the signature by itself |
| Later, or a link page `/p/{key}/index.html` | The Worker asks `GET /v1/page-views/{key}` and remembers the answer for 60 s |
| A page is taken back | It stops within about a minute |
| Convex does not answer | The page stays closed (503) |
| Publish, delete | Convex sends `PUT /files/{folder}/{path}` or `DELETE /files/{folder}`, signed. R2 checks the SHA-256 of every file |

## What Convex keeps

| In R2, folder `pages/{id}/{16 hex}` | In Convex |
| --- | --- |
| `index.html` and its pictures | `.source/page.json`, the content file. It is never served |

- **Staff and the Ticket's customer open a page in the app.** `pages:openPage` checks the
  person and gives an address for one hour. The app asks again every 20 minutes while the
  page is open. Who may see the Ticket is checked again each time the Worker asks, so an
  address stops when the Ticket gets another customer.
- **Sharing** (`pages:sharePage`) changes only who may open the page. The files stay where
  they are. "Anyone with the link" has a key of its own, and taking the page back throws
  the key away.
- **The newest page loads ahead**, out of sight, 1.5 seconds after its Ticket opened. Opening
  it then shows at once. It does not load ahead with data saving on.
- **A publish that stops halfway** keeps what arrived. The same request ID sends only the rest.
- **A new version of a page** is stored in a folder of its own first. Then the two change
  places in one step: the page keeps its id, its key and its readers, and the old folder is
  removed like that of a removed page. An address in use follows within a minute.
- **Removing files** is part of `pages:reclaim` and waits for `MEDIA_CLEANUP_ENABLED=true`.
  `page_files:clear` deletes the folder at Cloudflare first and then what Convex keeps, and
  is started again if it fails. A template page on a live Ticket is never removed by itself.

## Settings and code

- One secret, `PAGE_FILES_SECRET`, the same in Convex and in the Worker and at least 32
  characters. There are no R2 keys. A signature covers method, path, content hash, type and
  time, and is refused after 60 seconds.
- `convex/domain/page_files.ts` is the only module that talks to the Worker.
  `shared/page-pass.ts` makes and checks passes and signatures on both sides.
- `workers/` may import only `shared/`; `pnpm check:arch` checks it.

## On this computer

`pnpm dev` starts the Worker on the worktree's pages port with a bucket in
`.wrangler/state`, and gives the local Convex backend `PAGE_FILES_URL` and
`PAGE_FILES_SECRET`. No Cloudflare account is used, and Cloudflare keys in your shell are
not passed on.

`page_files:check` is an internal function that stores a sample file, opens it, sees it
closed when Convex says no, and removes it. Run it on any deployment after its settings
changed; every line should say `ok`.

```bash
pnpm convex:local run page_files:check      # while the Worker runs and `pnpm dev` does not
pnpm test:one tests/page_worker.test.ts     # Cloudflare's own engine, no account
```

## At Cloudflare

| | Development | Live |
| --- | --- | --- |
| Worker and bucket | `track-trace-pages-dev` | Made when template pages go live |
| Settings of the Worker | `PAGE_FILES_SECRET` (secret), `CONVEX_SITE_URL` | Its own secret |
| Settings in Convex | `PAGE_FILES_URL`, `PAGE_FILES_SECRET` | Its own secret |

The account also holds buckets of other live projects. Touch only names that start with
`track-trace-`. Only a person with the Cloudflare key deploys:

```bash
pnpm exec wrangler deploy --config workers/pages/wrangler.jsonc --var CONVEX_SITE_URL:https://<deployment>.convex.site
pnpm exec wrangler secret put PAGE_FILES_SECRET --config workers/pages/wrangler.jsonc
```

A new secret needs a minute or two to reach every Cloudflare machine; until then some
requests answer 500. Then run `page_files:check`.

### Measured

23 December 2026, from Bangkok, the development Worker and bucket (hint: Asia Pacific), the
sample Result, `scripts/pages/measure.ts`. Cloudflare answered from Singapore.

| | Middle | Slowest of ten |
| --- | --- | --- |
| Connect | 88 ms | 223 ms |
| Worker only, first byte | 64 ms | 138 ms |
| Page from R2, first byte | 198 ms | 578 ms |
| Picture from R2, first byte | 229 ms | 371 ms |
| R2's own part | 143 ms | 507 ms |
| Browser: first words, new address | 236 ms | 537 ms |
| Browser: first picture | 250 ms | 576 ms |
| Browser: jump to a picture not loaded yet | 173 ms | 281 ms |
| Store one file, five at once | 623 ms | 838 ms |

Not in these numbers: Convex making the address, and a phone's mobile line.
