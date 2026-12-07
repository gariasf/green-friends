# Collector

`collector/` is the Worker that takes what the phone shares, Usage data and Crash reports (ADR-0013, spec #113): it checks each batch against the allowlist it shares with the app, and writes one Analytics Engine data point per event. Read this before changing it, `src/core/allowlist.ts`, or anything the phone sends. The phone's side is in `docs/agents/expo-online.md`.

It's its own npm package, like `relay/`: root `npm test` and `npm run typecheck` leave it out (`tsconfig.json` excludes it), root `npm run lint` and `npm run check` cover it.

## What it does

- **One route:** `POST /v1/batch` at `https://t.your-green-friends.com`. Any other path is 404, any other method 405.
- **Its checks, in this order:**
  1. The client IP's rate limit (the `LIMITER` binding, 20 a minute): 429.
  2. A `Content-Length`, since a body's size can't be checked before it's read without one: 411.
  3. At most 64 KB (`BATCH_MAX_BYTES`): 413.
  4. JSON that passes the allowlist (`batchProblem`): 400, with the path of the first thing wrong as its body, such as `events[0].fields.alert`.
- **A batch that passes** gets 204, and each of its events becomes one data point in the `green_friends_events` dataset (the `EVENTS` binding). A crash new to its build is emailed to the owner (see The crash alert).
- **It needs no secret** (ADR-0013), so the store build carries none (ADR-0012). Anyone can post to it; the allowlist, the size caps and the rate limits bound what that gets them.

### A data point

| Part          | Holds                                                                                                             |
| ------------- | ----------------------------------------------------------------------------------------------------------------- |
| `index1`      | the event's name                                                                                                  |
| `blob1`–`9`   | the envelope, in `ENVELOPE_FIELDS`' order: schemaVersion, consentVersion, appVersion, build, channel, iosMajor, language, region, batchId |
| `blob10`      | the event's local day                                                                                             |
| `blob11`…     | the event's fields, in the order `EVENT_FIELDS` lists them; a list is joined by newlines |
| `double1`     | the event's place in its batch                                                                                    |

- An `install`, an `active_week` and an `active_month` have no fields: their blobs end at `blob10`.
- An `active_day` fills `blob11`–`15`: daysSinceInstall, plants, digestOn (`true` or `false`), growingStartMonth, growingEndMonth.
- A `session` fills `blob11`–`12`: views, one `route=count` a line, and duration.
- A `plant_added` fills `blob11`–`12`: species, photo. A `plant_changed` fills `blob11`: change.
- A `care_logged` fills `blob11`–`14`: type, timing, backdated (`true` or `false`), from. A `care_changed` fills `blob11`–`12`: type, change.
- A `guide_opened` fills `blob11` with the Care Profile's id, a `symptom_opened` with the Symptom's.
- A `species_search` fills `blob11`–`12`: results, outcome.
- An `export`, an `import` and an `erase_all` fill `blob11`–`12`: outcome, plants. A `digest_opened` has no fields.
- An `error` fills `blob11`–`15`: alert, name, message, frames, screen.
- A `crash` fills `blob11`–`16`: kind, name, message, frames, screen, lastEventNames. `blob12`–`15` hold the same in both.
- `batchId` with `double1` names one event, which is how a reader drops duplicates. The id is random for each batch and stays with the phone's queue only until that batch lands (after that it's only inside the last batch sent, which See what's sent shows), so a batch sent twice (its 204 lost on the way back) carries the same id both times. It says nothing about the phone.
- Queries weight by `_sample_interval`, since Analytics Engine samples at volume.

## The crash alert

The first time a crash shows up in a build, the collector emails greenfriends@gariasf.com (spec #113, #119). It runs after the 204 (`waitUntil`), so a failed alert never fails a batch.

- **A crash is the same crash** when its build (appVersion, build number and channel), its kind, its error name and its top 5 frames match. The message isn't part of it. The `SIGHTINGS` KV namespace keeps one mark per crash, `crash:` and the SHA-256 of those, holding the day it was first seen. Marks never expire.
- **The email** comes from `alerts@your-green-friends.com` through the `ALERTS` binding (`send_email`, locked to the one address by `destination_address`). It gives the kind, the build, the error name, the scrubbed message, the screen and the top 5 frames: the same fields the data point holds, nothing more.
- **At most 10 emails a UTC day,** counted in `SIGHTINGS` under `alerts:<day>` (kept 2 days). A new crash past the cap isn't marked, so it gets its email on a later day if it comes back. KV is eventually consistent, so two phones crashing at once can each send an email, and the count can run a little over.
- **The count is written once a batch,** after its emails: KV takes one write a second to a key.
- **At most 10 distinct crashes are checked a batch,** the first ones in it, so a batch can't spend more than 11 KV reads.
- **The order:** the email first, then the marks, so an email that fails is tried again by the crash's next report.
- **It needs Email Routing** on `your-green-friends.com`, with greenfriends@gariasf.com a verified destination address, before the deploy that brings the alert. Sends to a verified address are free on every plan.
- **The `SIGHTINGS` namespace** (`green-friends-collector-sightings`) was made with `wrangler kv namespace create`, and its id is in `wrangler.toml`. Wrangler doesn't make a missing one on deploy.
- **Free limits:** a batch without a crash touches no KV. One with crashes reads the day's count and up to 10 marks, and writes a mark per email and the count once: at most 20 writes a day, well under KV's 1,000.
- **Anyone can post a crash,** as anyone can post a batch: ten made-up ones fill the day's cap, and the email repeats the batch's message, which only the allowlist's shape bounds (one line, 160 characters). Read an alert as a lead to check in the data, not as proof.
- **To try it,** post a batch holding a `crash` with a new error name and see the email arrive. To send one again, delete its mark with `wrangler kv key delete --binding SIGHTINGS --remote <key>`, or list them with `wrangler kv key list --binding SIGHTINGS --remote`.

## The allowlist is the contract

`src/core/allowlist.ts` is one file, imported by the app's core (`src/core/sharing.ts`) and by the Worker, as the Web view imports core. It lists the envelope, every event name and each field's shape, enumeration, bucket labels and maximum length.

- **A batch with anything outside it is refused whole,** so a mismatch fails in tests instead of quietly losing data.
- **Positions are fixed by order.** `ENVELOPE_FIELDS`' keys and each event's fields in `EVENT_FIELDS` are written as blobs in the order the file lists them. Add at the end; never reorder or remove.
- **A new event, field or enumeration value** means, together: the allowlist, the privacy policy and the App Privacy label. The collector is deployed before any app that sends it ships, or that app's batches get 400 and are dropped.
- **An error alert's title** is one of `ERROR_ALERTS`, and `alertError` takes nothing else. A new alert is a new enumeration value.
- **The contract's tests** sit on both sides. `src/core/sharing.test.ts` holds everything the app can record to the allowlist. `collector/test/collector.test.ts` posts a batch the app's own module built, and the same batch changed.

## Commands

```bash
npm --prefix collector ci             # its own dependencies (root npm install doesn't reach them)
npm run collector:test                # vitest in the Workers runtime (@cloudflare/vitest-pool-workers)
npm --prefix collector run typecheck  # regenerates worker-configuration.d.ts (git-ignored) from wrangler.toml, then tsc
npm --prefix collector run dev        # wrangler dev on localhost:8787, where a development build sends
npm run collector:deploy              # wrangler deploy, by hand (no CI deploys)
```

- The tests call the Worker's `fetch` with stand-in bindings, to read the data points it writes, to make the limiter refuse, and to read the alert emails and KV marks. They wait on the execution context, since the alert runs after the response.
- A `Request` built in a test carries no `Content-Length`, so the tests set it. Over real HTTP the client does: check 411 and 413 with `curl` against `wrangler dev`, sending the 411 one chunked.
- To see a development build's batch arrive, run `wrangler dev` and send the app to the background: its log shows `POST /v1/batch 204`.

## Deploys

- `wrangler deploy` makes the custom domain itself, the DNS record and the certificate, from `routes` in `collector/wrangler.toml`.
- **Only the zone's hostname serves it** (`workers_dev = false`, `preview_urls = false`), so every request passes the zone's WAF first.
- **The WAF rule.** The zone's one free rate-limiting rule is the collector's: requests whose path is `/v1/batch`, 10 in 10 seconds from one IP, then blocked for 10 seconds. The free plan matches a rate-limiting rule on the path only, never the hostname, and nothing else in the zone serves that path. It's set in the dashboard, under Security → Security rules, since Wrangler's login can't edit rulesets.
- **Check the rule from outside:** 16 quick `POST`s of `{}` get 400 from the Worker, then 429 with the body `error code: 1015` from the edge. The Worker's own 429 has no body.
- **Any other path or method on the hostname still reaches the Worker,** which answers 404 or 405 before its limiter. A free custom rule that blocks all but `POST /v1/batch` on the hostname would stop those at the edge; there is none.
- **Check a deploy from outside** with `curl`: a `GET` is 405, a body that isn't a batch 400, one over 64 KB 413. Cloudflare's edge hands the Worker a `Content-Length` even for a chunked body, so the deployed Worker answers that with 413 or 400; 411 shows against `wrangler dev` only.
- **Check that logs are off** in the API's list of the account's Workers (`GET /accounts/<account id>/workers/scripts`): the collector's `observability` is `null` and its `logpush` is `false`. A Worker that logs has `observability.enabled: true` there.
- **Read what arrived** with the Analytics Engine SQL API: `POST /accounts/<account id>/analytics_engine/sql`, the query as the body, `FROM green_friends_events`. Wrangler's own login can call both.
- The dataset's two rows from 2026-12-05 with `appVersion` `0.0.0` and the message `deploy check` are the first deploy's check, not a phone's.

## House rules

- **No logs.** `[observability] enabled = false` stays in `wrangler.toml`: Workers Logs would keep each request's URL and country. The Worker never calls `console.log` with anything from a request.
- **No IP.** The IP is the limiter's key and goes nowhere else. The Worker never reads `request.cf`, and writes nothing from a request's headers.
- **Only what the allowlist names is written.** A data point is built from the allowlist's keys, never by copying a batch.
- Never commit a Cloudflare API token or account id. `wrangler login` keeps its OAuth token in the user's home directory.
- `compatibility_date` can't be newer than the `workerd` that `@cloudflare/vitest-pool-workers` bundles, or the tests won't start; bump the two together.
- After editing `wrangler.toml`'s bindings, run the typecheck so `Env` follows.
