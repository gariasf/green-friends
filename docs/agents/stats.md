# Stats on the Umbrel

`ops/stats/` is the stack on the owner's Umbrel that keeps the collector's data past Analytics Engine's 3 months (ADR-0013, spec #113, #122, #123), with App Store Connect's daily reports beside it (#125). It holds Postgres; the archiver, which pulls every hour, reads crash frames with the build's source map, and keeps raw rows 25 months; and Grafana's five dashboards, served at `stats.your-green-friends.com` through a Cloudflare Tunnel behind Access. Read this before changing the archiver, the dashboards, the stack, or anything about how the archive is read; the collector's side, and what each blob holds, is in `docs/agents/collector.md`.

`ops/stats/archiver/` is its own npm package, like `collector/`: root `npm test` and `npm run typecheck` leave it out (`tsconfig.json` excludes `ops`), root `npm run lint` and `npm run check` cover it.

## What the archiver does

Each run, at start and then every hour (`src/main.ts`), calls `archive` (`src/archive.ts`) once:

1. **Retention.** Rows received over 25 months ago are deleted and added to `daily_counts`, in one statement. It goes first, so a pull that fails never holds deletion back.
2. **Pull.** It asks the Analytics Engine SQL API for `green_friends_events` from an hour before the newest row it holds (everything, on an empty archive), 1,000 rows a page. A data point shows in the API about a minute after it's written, stamped with its write time, so the hour's overlap catches the late ones.
3. **Keep each event once.** `(batch_id, place)` is the primary key and inserts skip conflicts, so the overlap and a batch the phone sent twice (its 204 lost) each land once.
4. **Read crash frames.** For each store build with an `error` or `crash` not yet read, it gets `<build>.map` from the R2 bucket `green-friends-source-maps` and runs Metro's own symbolication (`metro-symbolicate`, pinned to Metro's version, like the root's) over each frame. A missing map is asked for again next hour. Owner builds are never read: they share the store build's number but not its bundle.

5. **Apple's reports**, after `archive` and in a `try` of their own (`pullAppleReports`, `src/apple.ts`), so a failure there never holds back or undoes our own pull. Below.

A run that fails logs its error and changes nothing that the next run can't redo. An event name the archiver's allowlist doesn't know stops the pull: redeploy the stack from a commit whose allowlist has it. Analytics Engine keeps 3 months, so nothing is lost while it's stopped or while the Umbrel or the house is offline.

### Apple's reports

The archiver also pulls App Store Connect's **Analytics Reports API** for the app (Apple id `6823550934`), in the same hourly run. An hour costs about ten API calls; an instance already pulled is never downloaded again. Without the three `APP_STORE_CONNECT_*` stack variables it logs `Apple's reports skipped: no App Store Connect key in the stack` once at start and pulls only our own data.

1. **The request.** It lists the app's `ONGOING` report requests and uses one that isn't `stoppedDueToInactivity`; with none, it makes one (`POST /v1/analyticsReportRequests`) and logs `Apple's reports requested`. Apple stops a request whose reports aren't read "for a long time" (it doesn't say how long); the next run then makes a new one.
2. **The reports.** It lists the request's `APP_USAGE` reports and picks four by name: App Store Installations and Deletions (Standard), App Sessions (Standard), App Crashes and App Opt In (Apple's names on 2026-12-07: `App Store Installation and Deletion Standard`, `App Sessions Standard`, `App Crashes`, `App Opt In`). `REPORTS` matches them loosely. A report it can't find is logged every hour with the names Apple has: fix the pattern from that line.
3. **The instances.** For each report, the `DAILY` instances, oldest `processingDate` first, skipping those in `apple_instances`. An instance's segments are pre-signed links, good for 5 minutes, to a gzipped table (`.csv.gz`; the docs don't name the delimiter, so a header with a tab is read as tab-separated, else as comma-separated with quotes). Columns are read by name, never by place.
4. **One instance per day.** An instance can hold several days: late events and corrections for days up to the report's completeness window (5 days for installs, sessions and crashes, 3 for opt-in), and rarely older ones. Apple says the newest instance's rows for a day replace the older ones', never add to them. So a new instance's rows replace every row an older instance held for the same report and day, and only then is the instance written to `apple_instances`. A run cut short redoes the instance and adds nothing twice.

Apple keeps instances 35 days: an archiver stopped longer loses the days between. A `ONE_TIME_SNAPSHOT` request (at most one a month) could fetch them; the archiver doesn't make one.

What Apple counts (developer.apple.com/documentation/analytics-reports): installs, sessions and crashes only from people who share with app developers, and a report only for a day with at least 5 of them. Detailed reports add noise and drop rows under 5 devices; Standard reports don't, so the archiver reads Standard. Opt-in gives `Downloading Users` (first-time downloaders) and `Users Opting-In` (those of them who share).

### The tables

- **`events`**: one row per event. `received` (the data point's write time), `day` (the phone's local day), `name`, the envelope as columns (`app_version`, `build`, `channel`, `ios_major`, `language`, `region`, `schema_version`, `consent_version`), `batch_id` and `place`, `weight` (`_sample_interval`: sum it to count, never `count(*)`), and `symbolicated`.
- **`fields`** is jsonb, keyed by the allowlist's field names. Every value is the string the collector wrote (`'true'`, `'3'`), except `frames`, `views` and `lastEventNames`, which are arrays.
- **`symbolicated`**: one `source:line:function` per frame, in the frames' order, or null until the build's map is read.
- **`daily_counts`**: what's left of a row after 25 months. Grouped by `day`, `name`, the envelope columns but batch id and versions of schema and consent, and `fields` without `message`, `frames`, `views` and `lastEventNames`. `count` is the summed weight; a later deletion for the same group adds to it.

- **`apple_rows`**: one row per line of Apple's tables. `report` (`installs_and_deletions`, `sessions`, `crashes` or `opt_in`), `day` (the line's `Date`), `columns` (jsonb: the whole line keyed by Apple's own column names, every value a string, so `(columns->>'Counts')::numeric`), and where it came from: `instance_id`, `processing_date`, `segment` and `place`, the line's place in its segment (the last three are the primary key). The boards read `Event` (`Install`, `Delete`), `Download Type` (`First-time download`, …) and `Counts` for installs and deletions; `Sessions`; `Crashes`; `App Version`; `Downloading Users` and `Users Opting-In`. Apple says values aren't case sensitive, so the boards compare them with `lower()`. Kept without limit: they're Apple's counts of 5 or more people, with nothing about any phone.
- **`apple_instances`**: each instance pulled (`id`, `report`, `processing_date`).

The archiver makes all four tables (`CREATE TABLE IF NOT EXISTS`) as it starts, with or without Apple's key, so the boards always find them. A change to their shape needs a migration by hand, and the dashboards' queries changed with it: the archiver never alters a table.

## The dashboards

`ops/stats/grafana/` is Grafana's image: `Dockerfile` copies `provisioning/` (the data source `Archive`, uid `archive`, Postgres as the `stats` user) and `dashboards/` (one JSON file each) into the official image.

- **Overview:** active phones each day, week (ISO week, Monday first) and month; installs; active days by days since install, for retention; Apple's sessions each day, and Apple's installs (first-time downloads) and deletions each day.
- **Releases:** crash-free sessions by version; Apple's crash-free sessions by version and Apple's opt-in rate; the top Crash reports (crashes and errors) with symbolicated frames; errors by alert.
- **Features:** Care Events logged by kind, timing, backdated and where from; plants added; plant and care changes; screens and session length; Care Guides and Symptoms; Export, Import and Erase all data; the Daily Digest.
- **Catalog:** the Species added most (each a link to its Wikidata page), plants added without a Species, searches that find nothing.
- **Where:** language and region (from `active_month`), Season months (from `active_day`).

Every board has a **Channel** switch, `store` unless switched to `owner`, and keeps it and the time range when moving to another board through the links at the top. Apple's panels (titles starting `Apple:`) read `apple_rows`, which has no channel: Apple counts the App Store's app, so they filter on `'$channel' = 'store'` and show nothing on `owner`. Every other query reads `events` only, so a range older than 25 months shows nothing: `daily_counts` holds those days, and no board reads it yet (the first rows move there in 2029).

There are no IDs, so every number is a count of events. A panel's description says what it counts when that isn't plain: active days count a phone once a day, language and region once a month, crash-free sessions counts fatal crashes only and takes each as a session of its own (its session is never sent), and weekly and monthly charts and language and region take whole weeks or months from the one the range starts in.

**Changing a board.** The boards are read-only in Grafana (`editable: false`, `allowUiUpdates: false`). Change the JSON in `dashboards/`, then run `npm run stats:test` and redeploy the stack. To draft a panel in Grafana's editor, use **Save as** a copy, then copy its JSON back into the file. `test/dashboards.test.ts` (in the archiver's package, which has pglite) runs each panel's SQL against the archiver's own schema with Grafana's `$__timeFilter`, `$__timeFrom()`, `$__timeTo()` and `$channel` filled in: every query must return the owner's rows and nothing on `store`. A query that reads an `apple_` table is held to the reverse, over rows pulled from the fake App Store in `test/app-store-fixture.ts`: Apple's rows on `store`, nothing on `owner`; and Overview and Releases must each have one. A query using another Grafana macro fails the test until the test expands it too, and a bucket order (`array_position(ARRAY[…])`) must match its list in the allowlist.

Grafana keeps no volume: users, sessions and preferences go with each redeploy, and the admin password always comes from the stack variable.

## The stack

`ops/stats/compose.yaml`:

- `postgres` (18, data in the `postgres` volume, no published port).
- `archiver` (built from `ops/stats/archiver/Dockerfile`, with the repo root as context so it can copy `src/core/allowlist.ts`).
- `grafana` (built from `ops/stats/grafana/`, no published port, so the tunnel is its only way in; usage reports and update checks off).
- `cloudflared` (the tunnel's connector; it dials out to Cloudflare and forwards `stats.your-green-friends.com` to `http://grafana:3000`).

### Its secrets

They're stack variables in Portainer, never in the repo:

| Variable | What |
| --- | --- |
| `POSTGRES_PASSWORD` | Any long random string (`openssl rand -hex 24`). Postgres takes it only when the volume is first made: changing it later needs `ALTER USER stats PASSWORD …` too. |
| `CLOUDFLARE_ACCOUNT_ID` | The account's id (dashboard, Workers & Pages, right-hand column). |
| `CLOUDFLARE_API_TOKEN` | A token for that account only, with **Account Analytics: Read** and **Workers R2 Storage: Read**. Made under My Profile, API Tokens, Create Custom Token. |
| `GRAFANA_ADMIN_PASSWORD` | Grafana's `admin` password, the login after Access's code. Any long random string. |
| `TUNNEL_TOKEN` | The tunnel's token (below). |
| `APP_STORE_CONNECT_ISSUER_ID` | Optional. The Issuer ID on App Store Connect's Integrations page (below). |
| `APP_STORE_CONNECT_KEY_ID` | Optional. The key's Key ID. |
| `APP_STORE_CONNECT_PRIVATE_KEY` | Optional. The `.p8` file's text, `-----BEGIN PRIVATE KEY-----` to `-----END PRIVATE KEY-----`, pasted as it is. Portainer's one-line field turns its line breaks into spaces; the archiver rebuilds the key from its base64 body, so spaces, a literal `\n` or no breaks at all work. |

The compose file refuses to start without the first five. The three `APP_STORE_CONNECT_*` are optional: unless all three are set, Apple's pull is skipped, so the stack can be deployed before the key exists.

### Apple's key (the owner's steps, in App Store Connect)

Done once. Menu names from developer.apple.com's App Store Connect help, December 2026:

1. **API access**, the first time only, by the Account Holder: Users and Access → Integrations → App Store Connect API → Request Access, agree to the terms, Submit. Apple reviews the request.
2. **The key:** Users and Access → Integrations → App Store Connect API → **Team Keys** → Generate API Key (or +). Name `green-friends-stats`, Access **Admin**, Generate. Only Admin can make a report request; Admin, Finance and Sales and Reports can read the reports. A key's name and access can't be changed later: revoke it and make a new one. Once the first reports have arrived, a **Sales and Reports** key can replace the Admin one, as long as the request stays active.
3. **Download API Key**, next to it: the `.p8` downloads once only, and Apple keeps no copy. Its text is `APP_STORE_CONNECT_PRIVATE_KEY`. Keep it out of the repo (`.gitignore` has `*.p8`) and delete the file once it's in Portainer.
4. **The IDs:** the **Issuer ID** at the top of the Integrations page (Copy) is `APP_STORE_CONNECT_ISSUER_ID`; the **Key ID** in the Active list (hover, Copy Key ID) is `APP_STORE_CONNECT_KEY_ID`.
5. Add the three to the stack's environment variables in Portainer and **Update the stack**.

### The tunnel and Access (the owner's steps, in the Cloudflare dashboard)

Done once, Access first, so the hostname is never served without it. The docs' menu names as of December 2026:

1. **Zero Trust**, on the Free plan. It asks for a card on file and doesn't charge it.
2. **One-time PIN:** Zero Trust → Integrations → Identity providers → Add new identity provider → One-time PIN. New organisations no longer get it by default.
3. **The Access application:** Zero Trust → Access controls → Applications → Create new application → Self-hosted and private. Public hostname `stats` on `your-green-friends.com`; a policy that allows the email `greenfriends@gariasf.com` and nothing else; One-time PIN as its login method.
4. **The tunnel:** Networking → Tunnels → Create a tunnel, named `green-friends-stats`, Docker as the environment. The command it shows ends with `--token <token>`: that token is `TUNNEL_TOKEN`. Don't run the command: the stack runs `cloudflared`.
5. **The route:** the tunnel's Routes tab → Add route → Published application: subdomain `stats`, domain `your-green-friends.com`, service `http://grafana:3000`.

Check it from a private window: `https://stats.your-green-friends.com` asks for an email and sends the code; after it, Grafana's login, then Overview. Without the code, `curl -sI https://stats.your-green-friends.com` answers a redirect to `…cloudflareaccess.com`, never Grafana.

### Deploying it (the owner's steps, in Portainer on the Umbrel)

1. **Stacks → Add stack**, named `green-friends-stats`, build method **Repository**.
2. **Repository URL** `https://github.com/gariasf/green-friends`, reference `refs/heads/main`, compose path `ops/stats/compose.yaml`. The repo is public, so no credentials.
3. **Environment variables**: the five above, and Apple's three once the key exists.
4. **Deploy the stack.** Done when the archiver's log shows `archived at …` within a minute and the tunnel shows as healthy in the Cloudflare dashboard.
5. **Updates:** the stack's page, **Pull and redeploy**, after a change under `ops/stats/` or to `src/core/allowlist.ts`. The dashboards and the archiver's code live in the images the stack builds, and whether a redeploy rebuilds them wasn't confirmed: if a changed board or archiver doesn't show, say so before trying anything else.

Whether Portainer CE builds an image for a git stack wasn't confirmed before the first deploy: if step 4 fails on `build`, say so before trying anything else.

### Checking it

From the archiver's or Postgres's console in Portainer (`psql -U stats -d stats`):

```sql
SELECT count(*), count(DISTINCT (batch_id, place)), max(received) FROM events;
```

Both counts match after any number of runs.

Apple's: the first run with the key logs `Apple's reports requested`. Apple says the first reports take 1 to 2 days, then come daily; until then each run logs the reports it can't find and `0 new`. After that:

```sql
SELECT report, count(DISTINCT instance_id), min(day), max(day), count(*) FROM apple_rows GROUP BY report;
SELECT report, max(processing_date) FROM apple_instances GROUP BY report;
```

The newest `processing_date` is yesterday's or today's. Apple makes no report for a day with fewer than 5 people sharing, so a quiet app has gaps, and crashes may have no rows at all. A day's installs match App Store Connect's Analytics page only roughly: it counts everyone, the reports only people who share. Compare the first with the SQL API's `SELECT count() FROM green_friends_events`: the archive can be lower only by events sent twice. The two `deploy check` rows from 2026-12-05 are one batch posted twice, so on 2026-12-07 the API had 24 rows and the archive 23.

To try the stack on a Mac, export the five variables (any `TUNNEL_TOKEN`), and run `docker compose -f ops/stats/compose.yaml -f <override> -p stats-check up --build -d postgres archiver grafana`, where the override file gives `grafana` the port `127.0.0.1:3300:3000`, `GF_SECURITY_COOKIE_SECURE: 'false'` and `GF_SERVER_ROOT_URL: http://localhost:3300`; `down -v --rmi local` (with the variables still set) removes it. Grafana's `POST /api/ds/query` with the admin login runs a panel's query with its macros expanded, which is how every panel was checked on 2026-12-07. Wrangler's own login works for the token: read it inside a script, never print it (`docs/agents/collector.md`).

## Commands

```bash
npm --prefix ops/stats/archiver ci             # its own dependencies
npm run stats:test                             # vitest, Postgres from pglite in memory, the dashboards' queries too
npm --prefix ops/stats/archiver run typecheck
```

The tests call `archive` with pglite as the database and a fake Cloudflare that pages its rows by the query's `LIMIT` and `OFFSET`; the source map is made in the test with `source-map`'s generator. Apple's side runs against a fake App Store in `test/app-store-fixture.ts`: two items a page through `links.next`, gzipped tables with Apple's documented column names, and an EC key made in the test, whose public half checks the JWT's signature.

## House rules

- **No secret in the repo.** The compose file names the variables only, and Apple's `.p8` never enters the repo.
- **Apple's pull never blocks ours.** It runs after `archive`, in its own `try`.
- **The tunnel never carries data coming in** (ADR-0013). The archiver only pulls, the stack publishes no port, and the tunnel's one route is Grafana behind Access.
- **Every query filters on `$channel`.** The test fails a panel that shows `store` anything when only owner rows exist, and an Apple panel that shows `owner` anything.
- **The allowlist decides the columns.** The archiver reads blob positions from `ENVELOPE_FIELDS` and `EVENT_FIELDS`' order, as the collector writes them, and never hard-codes a blob number for a field. The tests' data points spell their blobs out, so they check that reading against the collector's layout.
- **Retention is 25 months from receipt** (`/privacy`, `docs/art-30-record.md`). Change those with it.
