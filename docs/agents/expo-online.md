# Expo: what goes online

The phone goes online for three things only. Sync and Identify need a build that carries the app token. Sharing, which sends Usage data and Crash reports to the collector, needs the user's switches on, in any build. Read this before touching any of them, a Pairing link, or anything that would send data off the phone. The relay's side is `docs/agents/relay.md`, the Web view's `docs/agents/web.md`, the collector's `docs/agents/collector.md`.

## The app token gates Sync and Identify (ADR-0012)

- Only a build carrying the app token reaches the relay: `HAS_APP_TOKEN` (`src/ui/appToken.ts`), from `EXPO_PUBLIC_APP_TOKEN` in the git-ignored `.env.local`, inlined at bundle time.
- The App Store build never carries it (`docs/agents/app-store.md`): Settings has no Sync section, Sync's stored status reads as off, and Pairing links are ignored.
- Anything new that reaches the relay shows only where `HAS_APP_TOKEN` holds, never unconditionally.

## Sharing (ADR-0013, spec #113)

Nothing is recorded to be sent, and nothing is sent, until the user says yes: two switches, Share usage and Share crash reports, both off until the ask is answered or one is turned on under Help improve Green Friends in Settings. Nothing is kept on the phone before that either: `sharing.json` is first written by an answer or a switch. Share usage records which days, weeks and months the app was used, each session's screens, and what was done in them (Feature events, below). The token plays no part, but for the envelope's `channel`: `owner` with it, `store` without.

### Who does what

- `createSharing` (`src/core/sharing.ts`) owns the switches, the ask's once, the active pings, the session, the feature events, the bucketing, the queue and its caps, the scrubbing and the envelope, over three adapters: `Collector`; `Ask`, the alert; and `garden`, which reads `GardenFacts`. `src/ui/useSharing.ts` implements them and keeps the state.
- `src/core/allowlist.ts` is everything a batch may hold, shared with the collector, which refuses a batch with anything else. Changing what's sent starts there (`docs/agents/collector.md`).
- `alertError` (`src/ui/Form.tsx`) records an `error` before it shows its alert: which alert, the error's name, its message, its frames and the screen. Its title is one of the allowlist's `ERROR_ALERTS`.
- What fails without an alert is recorded as a `crash`, of one of three kinds (`CRASH_KINDS`), from `src/ui/useSharing.ts`:
  - **`fatal`:** the JS global handler (`ErrorUtils`) records a fatal error, then hands it to React Native's own handler, which ends the app. The record is written before the hand-over, so it goes at the next launch. A non-fatal error is handed on unrecorded.
  - **`rejection`:** a rejected promise nothing handles. React Native turns Hermes's rejection tracker on in development only, so `useSharing.ts` turns it on itself, in every build. In development it hands the rejection on, so LogBox still shows it.
  - **`render`:** `ScreenFailure` (`src/ui/EmptyState.tsx`) records the error it shows: a screen that threw, the root layout that threw (its `ErrorBoundary` export) or a failed boot.
- **A render error no boundary catches is never recorded:** React Native sends it straight to its native handler, past the global one. So every route and the root layout sit under a boundary.

### The ask

- **Once:** `sharing.askOnce()` shows the alert while the user hasn't answered one, and does nothing after an answer or while the alert is up. An app that ends with the alert up asks again.
- **Where:** after a plant is saved (New plant's Add, Edit plant's Save) and after care is logged (Today, the Plant screen, the log sheet). A new place that does either calls it too, after the write.
- **Its answers** set both switches: Share both, Only crash reports, and Don't share, the alert's cancel button. A switch turned on by hand earlier follows the answer.
- **Its words** are `ASK`, beside `CONSENT_VERSION`. A change to the words takes a new version.
- **The consent version** an envelope carries is the one the user agreed under: the current one when a switch is turned on or the ask is answered with something shared. A switch turned off leaves it.
- **Erase all data** calls `sharing.erase(plantCount)`: both switches off, nothing waiting, no session, and the ask comes again. The last active day stays, so a ping that went isn't sent again. Where nothing was ever shared it writes nothing. While usage was shared it sends one last batch, its own `erase_all` (Feature events).
- The alert is native, so checking it on the simulator takes real taps (an XCUITest runner).

### Usage data

Recorded only while Share usage is on, by `createSharing`. The pings and the session come from three calls `useSharing` makes: `startSession` at launch and each time the app comes forward, `viewScreen` on every navigation, `endSession` as the app leaves. A launch in the background (iOS handing back a finished upload) starts nothing.

- **The active pings** go with the first use of a local day, in this order:
  - `install`, once in the install's life, with the first ping ever. Its day is the day it's recorded, never the install day.
  - `active_day`, with days since install, the plants being cared for (`plantCount`, Archived ones left out), whether iOS lets the Daily Digest through, and the Season's two months.
  - `active_week`, where that day is the first used in its ISO week (`isoWeek`, `src/core/dates.ts`), and `active_month` likewise.
- **A switch turned on counts as a use:** Share usage on, by hand or by the ask's Share both, pings at once and starts the session there.
- **Once per period** rests on the last day pinged: the newest `active_day` still waiting, or else the mark `lastActiveDay`, the last one the collector took. A ping goes only for a later day, so a day lived twice (flying west) or a clock set back pings nothing new.
- **A ping that never went is made again** at the next use, `install` included: one deleted while it waited (the switch off, Erase all data) or one the collector refused. The mark moves only on a 2xx.
- **One known limit** (the `ponytail:` note in `ping`): a clock set ahead and back pings nothing until that day comes.
- **The install day** is the local day the Garden's database file was made, which `garden` reads with each ping (`GardenFacts.installDay`, from expo-file-system's `File.info().creationTime`). It's never kept and never sent: only `daysSinceInstall`, as a bucket.
  - The file is made the first time the app runs. Erase all data, an Import and Restore from sync change its rows, never the file, and an app update keeps it, so a 1.0 install reports its real days since install.
  - An iPhone restored from iCloud or a computer, or moved to a new one, may make the file anew (untried on a real phone): that phone then counts from the day it was restored.
  - A phone whose date can't be read sends `pre` and no `install`.
  - An `installDay` an earlier build kept in `sharing.json` is dropped as the state is read, and the file is written again without it.
- **The buckets** are the allowlist's labels (`DAYS_SINCE_INSTALL`, `PLANT_COUNTS`, `SESSION_DURATIONS`), each with its `*_STARTS` beside it, place for place. Days since install are each day to 30, then `31-60`, `61-90`, `91-180`, `181-365`, `366+`.
- **A session** runs from the app coming forward to its leaving, and is dated by the day it began. It holds each screen's views as `route=count` (the route's pattern, as a Crash report's screen; 30 screens and 999 views each at most), the screen it opened on included, and how long it lasted as a bucket.
  - Nothing is counted while Share usage is off: a session begun by the switch starts at the switch, with no screen from before.
  - Share usage off, or Erase all data, drops the session with what waits.
  - A session the app ends in the foreground (a crash, a kill) is never recorded.
- **`garden` reads the database, its file's creation date and the notification permission**, so a ping waits for it, and a read that fails (a failed boot) leaves the ping for the next use. A send never waits for a ping.

### Feature events

One `recordUsage(name, fields)` call (`src/ui/useSharing.ts`) after the action has succeeded, or after it has failed where the event carries an `outcome`, kept only while Share usage is on. A new action worth counting calls it too, with an event the allowlist names. No field holds a name, a Note, or anything typed or searched: each is an enumeration, a bucket label or an id the app ships with.

| Event                           | Recorded by                                                                                                                                              | Fields                                                                                        |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `plant_added`                   | New plant's Add                                                                                                                                          | `species`: the catalog Species id, or `none`; `photo`: `camera`, `library` or `none`          |
| `plant_changed`                 | Edit plant's Save where anything but the photo changed (`edit`), Archive, Unarchive, Delete plant, and a photo set on a plant that exists (`photo`, with `frame` where its frame was moved by hand) | `change`                                                                                      |
| `care_logged`                   | Today's circles and Not dry yet, the Plant screen's tiles, the log sheet                                                                                | `type`, `timing`, `backdated`, `from`                                                         |
| `care_changed`                  | the Care Event sheet's Save where something changed (`edit`) and Delete, and an Undo (`undo`)                                                                                   | `type`, `change`                                                                              |
| `guide_opened`                  | the Plant screen's Full Care Guide row                                                                                                                   | `profile`: the Care Profile's id                                                              |
| `symptom_opened`                | a Symptom's row                                                                                                                                          | `symptom`: the Symptom's id                                                                   |
| `species_search`                | the species search, as it closes                                                                                                                         | `results`: `0`, `1`, `2-5` or `6+`; `outcome`: `picked`, `none` or `cancelled`                |
| `export`, `import`, `erase_all` | Settings                                                                                                                                                 | `outcome`: `ok` or `error`; `plants`: `active_day`'s bucket of the plants being cared for     |
| `digest_opened`                 | a tap on a Daily Digest (`useSharing`)                                                                                                                   | none                                                                                          |

- **Nothing from before the answer:** the plant or care that brings the ask is itself never recorded, since Share usage is still off as it's saved.
- **`timing`** (`careTiming`) is the care's status as the app showed it before the log, so `recordCareLogged` takes the care read before the write:
  - `early` while it was upcoming, `due` on its day, then `overdue-1`, `overdue-2-3`, `overdue-4-7`, `overdue-8+`.
  - `unscheduled` for care with no Care Schedule or Paused, for a Note, and for a plant out of care.
  - A Soil check takes watering's.
- **`backdated`** says the log's day was moved back. Its timing is still today's status, never that day's.
- **`from`** is `today` for Today's own buttons and for the log sheet its More menu opens (the `from` param of `/plants/[id]/log`), and `plant` for everything else.
- **`species_search`** is recorded once per search, as `SpeciesSearch` goes away, and only if something was typed. `results` counts what the last text typed found, `none` is Add without a species, and `cancelled` is a search left any other way, a Keep under the results included.
- **`plant_added`'s `photo`** is `none` where the photo failed to save. A frame moved by hand on a new plant's photo records nothing.
- **`export` is `ok`** once the share sheet has closed, whatever was done with the zip. An Import the user cancels in the file picker records nothing, and neither does Restore from sync.
- **`erase_all` is sent by the erase itself:** once the switches are off nothing can be recorded, so `sharing.erase` sends a batch of its own holding the one event, with the count of plants from before. It goes once, with no retry, and what was waiting is deleted unsent. An erase that fails records `error` the usual way, with the same count.

### See what's sent

- A row under the switches opens `app/(tabs)/settings/sent.tsx`: the batch waiting and the last one sent, as indented JSON.
- **Waiting** is `sharing.waiting()`, the next batch byte for byte as it will go, its id included. It's built on each read, since the envelope's version, language and region are read as it goes.
- **Last sent** is the state's `lastSent`: the last batch the collector answered, a refusal included. A batch it couldn't take (408, 429, 5xx, no connection) stays waiting instead.
- A batch cancelled on its way (a switch turned off, Erase all data) is never shown as sent, though it may have reached the collector.
- After a reinstall there's no last batch, whatever went before: the empty line says "Nothing on record", never that nothing was sent. After Erase all data the last batch is the erase's own once the collector has answered it, or none where usage wasn't shared or the collector couldn't take it.

### What a report holds

- **The message** is scrubbed (`scrubMessage`): without quoted text, URLs, emails, paths, UUIDs, times of day and numbers of 3 or more digits, cut to 160 characters.
- **Its first line only,** and the lines Expo adds for a native failure's cause (`→ Caused by:`). drizzle's `Failed query` error lists the query's values, the user's words among them, on its second line; the phone's driver doesn't throw it today.
- **The scrub can't see a value that isn't in quotes.** A new core message that names what the user typed, or a value read from a file, puts it in quotes.
- **Frames** are a function's name and its position in the bundle (`importExport@1:234567`), 30 at most, read from after the message a stack opens with. Never the bundle's path, which holds the app container's UUID.
- **The screen** is the route's pattern from `useSegments` (`/plants/[id]/log`), never a plant's id. `ScreenFailure` reads its own, since a screen that fails as it opens is one navigation ahead of the route `useSharing` keeps.
- **A crash** holds its kind where an error holds its alert, and `lastEventNames`: the names of the 10 events recorded before it, oldest first, Usage data's among them. A name is noted only while Share crash reports is on, and Usage data's names are dropped when Share usage goes off. They're kept in memory only, never in `sharing.json` but inside a crash, and are gone when the switch goes off or the app ends.
- **The envelope** carries the consent version, the app's version and build, the channel, the iOS major version, the phone's first language and its region setting (`localeOf`), and a random id for the batch, given as its first event is queued and kept with the queue until the batch lands; after that it's only inside the last batch sent. No id for the phone, no time of day.

### When it sends

- At launch and as the app leaves the foreground, once its session is recorded (`useSharing`, from the root layout and from its failure view, so a boot that fails on every launch still reports), one batch of up to 200 events a time, through expo-file-system's `File.upload` with `sessionType: 'background'`, as Sync's upload goes.
- The day's pings are recorded a moment after launch, so they go with the first leave, beside its session: one request a visit.
- A send that fails, or that the collector answers with 408, 429 or 5xx, keeps the queue for the next time. Any other answer drops the batch, a refusal (400) included.
- A batch sent again goes under the id it first went with, so a copy the collector already wrote can be dropped by whoever reads the data. Whatever moves the queue's events (the oldest dropped, a switch's events deleted) ends that id, since it names each event by its place.
- The id is made with `crypto.randomUUID`, which Hermes lacks until the root layout installs it, after `useSharing.ts` has created the module and set the crash handlers. So `createSharing` never makes one as it's created, an event recorded before then is queued without an id, and a queue without one gets it as it's sent.
- The queue holds 500 events or one batch's 64 KB at most, the oldest dropped first.
- A development build (`__DEV__`) sends to `http://localhost:8787` only, where `npm --prefix collector run dev` listens, never to `t.your-green-friends.com`.

### Checking a crash in a development build

- Through Metro's inspector, with the switch on: a `throw` inside a `setTimeout` is a fatal error (LogBox shows it and the app lives on), and `Promise.reject(new Error(…))` an unhandled rejection, which Hermes reports a moment later, so wait a few seconds.
- A render error: replace a core function a screen calls as it renders with one that throws, open the screen, put the function back and press Try again.
- `sharing.state().queue` (`src/ui/useSharing.ts`) and `Documents/sharing.json` show what was recorded. `simctl terminate` ends the app without the send that leaving the foreground starts, so the next launch's `POST /v1/batch 204` in `wrangler dev`'s log is that report.

### What the phone keeps

- Both switches, whether the ask was answered, the consent version, the last day whose ping went, the queue with its batch id and the last batch sent are `Documents/sharing.json`: never in an Export, and gone with the app, so a reinstall starts with sharing off and the ask to come. The file doesn't exist until the ask is answered or a switch is turned on, and `createSharing` writes it only when the state changes.
- Turning a switch off deletes the events it had queued, and cancels a batch on its way if it held any (the `AbortSignal` the adapter gets). An `error` and a `crash` are Share crash reports' (`CRASH_REPORT_EVENTS`); any other event is Share usage's. Share crash reports off also forgets the event names in memory. The last batch sent stays until Erase all data.
- A batch goes from a file in `Caches/sharing/`, which is emptied at launch. A background upload can outlive the app that started it, and this JS runtime can't cancel one an earlier run left waiting; taking its file away is the best it can do, untested against an upload that waits for a connection.

## Identify (ADR-0007, spec #44)

- Hidden in New plant since 2026-09-27 by `IDENTIFY_SHOWN` (`app/plants/new.tsx`). Back on means `HAS_APP_TOKEN`, never `true`.
- It sends the prepared photo on the user's tap, and never otherwise, through the relay's `POST /identify` on to Pl@ntNet.
- `src/ui/useIdentify.ts` implements core's `IdentifyRelay` (`src/core/identify.ts`) over `fetch`, shrinks the photo to 1280 px with `prepare` (`src/ui/Photo.tsx`), and maps Pl@ntNet's candidates to Suggestions through `suggestSpecies` and the bundled name index.
- An answer in any shape but candidates fails inline as "Identify didn't work": the whole run sits in one `try`.

## Sync (ADR-0006, spec #35)

### Who does what

- `createSync` (`src/core/sync.ts`) owns when to upload and the 25 MB Snapshot cap (`SNAPSHOT_CAP_BYTES`, the relay's `MAX_BYTES`), over a `SyncRelay` adapter.
- `src/ui/useSync.ts` implements the adapter over `fetch` to the relay at `RELAY_URL` (core's, which the Web view reads from too), and seals each Export with expo-crypto: `aesEncryptAsync`, whose combined form is the Snapshot's `iv | ciphertext | tag`.
- Hermes has no WebCrypto, so crypto in the app is expo-crypto's, never `crypto.subtle`.
- The key derivation (`deriveSyncKeys`) is core's, taking a SHA-256 function, so the Web view derives the same ids through WebCrypto. `src/test/snapshot-fixture.json`, sealed by WebCrypto, pins it.

### When it uploads

- From the root layout: after every burst of writes (2 s after the last), at launch and back in the foreground. It does nothing while Sync is off.
- As the app leaves the foreground, `sync.flush()` sends a waiting upload at once rather than after the rest of the delay.
- `put` sends the sealed Snapshot from a cache file through expo-file-system's `File.upload` with `sessionType: 'background'`, so iOS finishes it while the app is suspended (spec #99, #101). Its promise only settles if this JS runtime is still alive.
- Each upload builds the whole Export on the JS thread first; its cost is in `docs/agents/expo-data.md`.

### When an upload fails (spec #99)

- A failed upload keeps its kind and the owner's words (`putProblem`, from the adapter's `RelayError` status).
- No connection, the relay's trouble (408, 429, 5xx) or anything else on the phone is tried again after 1, 2, 4, 8, then every 15 min while the app is open.
- A refusal (any other status) or a Snapshot too big waits for the next change or Sync now, since each try sends the whole Garden.
- Settings shows the words in `caution`, and a spinner beside "Syncing…" in Last synced while an upload is on its way (Sync now greyed).
- The Settings tab takes a `!` badge in `caution` while `syncNeedsOwner` holds: a refusal or too big at once, other failures after an hour.
- Last synced says how long ago with `syncedAgo` (`src/ui/words.ts`, as the Web view's Synced does), read again every 30 s and on returning to the foreground.

### What the phone keeps

- The key lives in expo-secure-store with `AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY`: it survives a reinstall but never leaves the device.
- Sync's status (on, Last synced, the last problem, unsynced writes) is `Documents/sync.json`: gone with the app, never in an Export, and a file so that writing it fires no database change.
- iCloud restores that file without the key, so a status without a key loads as off (`statusAtLaunch`, core). `syncing` is never kept across launches: an upload the app's end cut off goes again.

### Restore and reset

- Restore from sync (`sync.days`, `sync.restore`) downloads a day's Snapshot, opens it (`AESSealedData.fromCombined`) and runs `importExport`, so a restore is an Import.
- Reset sync (`sync.reset`) queues behind any upload, `DELETE`s the garden, and only then keeps a new key.
- What the relay answers is trusted for nothing: a Snapshot opens only under the key (AES-GCM), and a day list in any other shape ends in the restore's alert.

## Pairing links

- A Pairing link opened on the phone is `greenfriends://pair#k=…`, the Web view's Open in Green Friends. `useSync` takes it from expo-linking (`getInitialURL` and the `url` event), and `app/+native-intent.tsx` keeps it off the router, which has no such route.
- Any web page can open one, and whoever made the link can read whatever syncs under it. So `useSync` asks first unless the phone already syncs under that very key, an empty Garden included: what it gains later would go up under the opened link.
- Pairing (`sync.pair`) keeps the key behind any upload, offers an empty Garden the latest Snapshot, and turns Sync on without uploading, so a declined restore never replaces today's Snapshot. A Garden with plants uploads under the new key.
- The key in a link is checked as 43 base64url characters (`keyFromFragment`); anything else is "This Pairing link is damaged".
- Test it on a simulator with `simctl openurl`. Its "Open in Green Friends?" prompt and the app's alerts need real taps (an XCUITest runner), since they are native.
