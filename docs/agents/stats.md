# Stats on the Umbrel

`ops/stats/` is the stack on the owner's Umbrel that keeps the collector's data past Analytics Engine's 3 months (ADR-0013, spec #113, #122). It holds Postgres and the archiver, which pulls every hour, reads crash frames with the build's source map, and keeps raw rows 25 months. Read this before changing the archiver, the stack, or anything about how the archive is read; the collector's side, and what each blob holds, is in `docs/agents/collector.md`.

`ops/stats/archiver/` is its own npm package, like `collector/`: root `npm test` and `npm run typecheck` leave it out (`tsconfig.json` excludes `ops`), root `npm run lint` and `npm run check` cover it.

## What the archiver does

Each run, at start and then every hour (`src/main.ts`), calls `archive` (`src/archive.ts`) once:

1. **Retention.** Rows received over 25 months ago are deleted and added to `daily_counts`, in one statement. It goes first, so a pull that fails never holds deletion back.
2. **Pull.** It asks the Analytics Engine SQL API for `green_friends_events` from an hour before the newest row it holds (everything, on an empty archive), 1,000 rows a page. A data point shows in the API about a minute after it's written, stamped with its write time, so the hour's overlap catches the late ones.
3. **Keep each event once.** `(batch_id, place)` is the primary key and inserts skip conflicts, so the overlap and a batch the phone sent twice (its 204 lost) each land once.
4. **Read crash frames.** For each store build with an `error` or `crash` not yet read, it gets `<build>.map` from the R2 bucket `green-friends-source-maps` and runs Metro's own symbolication (`metro-symbolicate`, pinned to Metro's version, like the root's) over each frame. A missing map is asked for again next hour. Owner builds are never read: they share the store build's number but not its bundle.

A run that fails logs its error and changes nothing that the next run can't redo. An event name the archiver's allowlist doesn't know stops the pull: redeploy the stack from a commit whose allowlist has it. Analytics Engine keeps 3 months, so nothing is lost while it's stopped or while the Umbrel or the house is offline.

### The tables

- **`events`**: one row per event. `received` (the data point's write time), `day` (the phone's local day), `name`, the envelope as columns (`app_version`, `build`, `channel`, `ios_major`, `language`, `region`, `schema_version`, `consent_version`), `batch_id` and `place`, `weight` (`_sample_interval`: sum it to count, never `count(*)`), and `symbolicated`.
- **`fields`** is jsonb, keyed by the allowlist's field names. Every value is the string the collector wrote (`'true'`, `'3'`), except `frames`, `views` and `lastEventNames`, which are arrays.
- **`symbolicated`**: one `source:line:function` per frame, in the frames' order, or null until the build's map is read.
- **`daily_counts`**: what's left of a row after 25 months. Grouped by `day`, `name`, the envelope columns but batch id and versions of schema and consent, and `fields` without `message`, `frames`, `views` and `lastEventNames`. `count` is the summed weight; a later deletion for the same group adds to it.

The archiver makes both tables (`CREATE TABLE IF NOT EXISTS`) as it starts. A change to their shape needs a migration by hand: the archiver never alters a table.

## The stack

`ops/stats/compose.yaml`: `postgres` (18, data in the `postgres` volume, no published port) and `archiver` (built from `ops/stats/archiver/Dockerfile`, with the repo root as context so it can copy `src/core/allowlist.ts`).

### Its secrets

They're stack variables in Portainer, never in the repo:

| Variable | What |
| --- | --- |
| `POSTGRES_PASSWORD` | Any long random string (`openssl rand -hex 24`). Postgres takes it only when the volume is first made: changing it later needs `ALTER USER stats PASSWORD …` too. |
| `CLOUDFLARE_ACCOUNT_ID` | The account's id (dashboard, Workers & Pages, right-hand column). |
| `CLOUDFLARE_API_TOKEN` | A token for that account only, with **Account Analytics: Read** and **Workers R2 Storage: Read**. Made under My Profile, API Tokens, Create Custom Token. |

The compose file refuses to start without all three.

### Deploying it (the owner's steps, in Portainer on the Umbrel)

1. **Stacks → Add stack**, named `green-friends-stats`, build method **Repository**.
2. **Repository URL** `https://github.com/gariasf/green-friends`, reference `refs/heads/main`, compose path `ops/stats/compose.yaml`. The repo is public, so no credentials.
3. **Environment variables**: the three above.
4. **Deploy the stack.** Done when the archiver's log shows `archived at …` within a minute.
5. **Updates:** the stack's page, **Pull and redeploy**, after a change under `ops/stats/` or to `src/core/allowlist.ts`.

Whether Portainer CE builds an image for a git stack wasn't confirmed before the first deploy: if step 4 fails on `build`, say so before trying anything else.

### Checking it

From the archiver's or Postgres's console in Portainer (`psql -U stats -d stats`):

```sql
SELECT count(*), count(DISTINCT (batch_id, place)), max(received) FROM events;
```

Both counts match after any number of runs. Compare the first with the SQL API's `SELECT count() FROM green_friends_events`: the archive can be lower only by events sent twice. The two `deploy check` rows from 2026-12-05 are one batch posted twice, so on 2026-12-07 the API had 24 rows and the archive 23.

To try the stack on a Mac, export the three variables and run `docker compose -f ops/stats/compose.yaml -p stats-check up --build`; `down -v --rmi local` removes it. Wrangler's own login works for the token: read it inside a script, never print it (`docs/agents/collector.md`).

## Commands

```bash
npm --prefix ops/stats/archiver ci             # its own dependencies
npm run stats:test                             # vitest, Postgres from pglite in memory
npm --prefix ops/stats/archiver run typecheck
```

The tests call `archive` with pglite as the database and a fake Cloudflare that pages its rows by the query's `LIMIT` and `OFFSET`; the source map is made in the test with `source-map`'s generator.

## House rules

- **No secret in the repo.** The compose file names the variables only.
- **The tunnel never carries data coming in** (ADR-0013). The archiver only pulls, and the stack publishes no port.
- **The allowlist decides the columns.** The archiver reads blob positions from `ENVELOPE_FIELDS` and `EVENT_FIELDS`' order, as the collector writes them, and never hard-codes a blob number for a field. The tests' data points spell their blobs out, so they check that reading against the collector's layout.
- **Retention is 25 months from receipt** (`/privacy`, `docs/art-30-record.md`). Change those with it.
