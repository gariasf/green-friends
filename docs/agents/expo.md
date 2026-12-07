# Expo / React Native

The phone app's house rules. Read this before changing anything under `app/`, `src/`, `modules/` or `scripts/`, then the topic doc your change falls under.

Green Friends is an Expo (CNG) app (ADR-0001):

| Folder     | Holds                                                                                       |
| ---------- | ------------------------------------------------------------------------------------------- |
| `app/`     | expo-router routes                                                                          |
| `src/core` | the domain, in plain TypeScript                                                             |
| `src/db`   | the Drizzle schema, the migrations and the expo-sqlite handle                               |
| `src/ui`   | shared components, hooks, and the adapters core takes                                       |
| `scripts/` | build-time tooling, TypeScript run directly by Node 24.3 or later (`engines` in package.json) |
| `modules/` | our own native code, a local Expo module                                                    |

## Topic docs

| Your change touches                                                        | Read first                   |
| -------------------------------------------------------------------------- | ---------------------------- |
| a screen, a component, styling, type, icons, motion, photos, accessibility | `docs/agents/expo-ui.md`     |
| Sync, a Pairing link, Identify, sharing, or anything else that goes online | `docs/agents/expo-online.md` |
| the schema, a migration, Export, Import, the Species catalog, Care Guides  | `docs/agents/expo-data.md`   |
| `app.json`, a config plugin, a dependency, native code, the icon or splash | `docs/agents/expo-native.md` |

## Expo has changed — do not trust your training data

Expo ships breaking changes every SDK release. Before writing code that touches an Expo, EAS, or React Native API:

1. Read the major version of the `expo` package in `package.json`.
2. Fetch the matching versioned docs: `https://docs.expo.dev/versions/v<major>.0.0/`
3. For anything else, fetch https://docs.expo.dev/llms.txt — an index of all Expo docs with corrections to common misconceptions. Follow its links; never answer from memory.

## Commands

```bash
npm run check                      # typecheck, lint and tests of the app, the Web view, the relay and the collector
npx expo install <package>         # ALWAYS use instead of npm add — resolves SDK-compatible versions
npx expo customize tsconfig.json   # regenerate the git-ignored typed routes: a fresh checkout, a new route
npm run db:generate                # drizzle-kit: regenerate drizzle/ after editing src/db/schema.ts
npm run species:build              # regenerate assets/species.json and assets/species-index.json from scripts/species/curated.json (queries Wikidata and GBIF)
npm run species:coverage           # Open Plantbook coverage spot-check; reads OPENPLANTBOOK_CLIENT_ID / _SECRET from .env.local (git-ignored)
npm run symbolicate -- <map>       # Crash report frames on stdin → file:line:function (docs/agents/app-store.md)
npm run ios                        # local dev build on the simulator (npx expo run:ios)
npx expo-doctor                    # diagnose dependency and config issues
```

Run `npm run check` before declaring any task done. `.github/workflows/checks.yml` runs the same on every pull request and on `main`. `npm test`, `npm run lint` and `npm run typecheck` each run the app's part of it.

## Core and the database

- `src/core` never imports React, React Native, Expo, or `src/db/client` (eslint enforces it). Core functions take the `Db` handle as their first argument; tests hand them an in-memory database from `src/test/db.ts`.
- A file is written with expo-file-system's `writeSync`, never `write`, which is async from SDK 58: the crash state and Import's photos must be on disk before the next line, and an unawaited write type-checks.
- Every write goes through a `src/core` mutation function. Components never call `db.insert`, `db.update` or `db.delete`.
- A screen that must react to writes reads again through `useAfterWrites` (`src/ui/useAfterWrites.ts`): expo-sqlite's `addDatabaseChangeListener`, debounced because it fires once per changed row. Drizzle's `useLiveQuery` re-runs on changes to its query's primary table only, and every screen here spans several: Today over `evaluateCare`, the Plant screen, the Garden and the archived view over plants and their photos.
- What depends on the day as well (Today, the Plant screen, the Daily Digests) uses `useAfterWritesOrForeground` (same file): read or planned again on returning to the foreground and at local midnight, where the day turns.
- Row ids come from the standard `crypto.randomUUID()` inside core. Hermes has no WebCrypto, so `app/_layout.tsx` installs Expo's native generator at boot. Core never imports `expo-*` for ids.

## Adapters

A side effect outside the database goes through a small adapter the core function takes after `Db` (spec #8, Testing Decisions). The app implements it; tests pass a fake.

| Adapter                 | Core declares it in    | The app implements it in         | Over                                   |
| ----------------------- | ---------------------- | -------------------------------- | -------------------------------------- |
| `PhotoFiles`            | `src/core/photos.ts`   | `photoFiles`, `src/ui/Photo.tsx` | `Documents/photos/`                    |
| `PendingNotifications`  | `src/core/digest.ts`   | `src/ui/useDigests.ts`           | expo-notifications                     |
| `ShareSheet`            | `src/core/export.ts`   | `app/(tabs)/settings/index.tsx`  | expo-sharing                           |
| `SyncRelay`, `SyncKeys` | `src/core/sync.ts`     | `src/ui/useSync.ts`              | `fetch`, expo-file-system, expo-crypto |
| `IdentifyRelay`         | `src/core/identify.ts` | `src/ui/useIdentify.ts`          | `fetch`                                |
| `Collector`, `Ask`      | `src/core/sharing.ts`  | `src/ui/useSharing.ts`           | expo-file-system, `Alert`              |
| `garden`                | `src/core/sharing.ts`  | `src/ui/useSharing.ts`           | the database, expo-file-system, expo-notifications |

- The database stores a photo's filename only, since the app container's absolute path moves between installs. `photoUri` resolves it at render time.
- `PendingNotifications` replaces the pending Daily Digests and remembers the soonest, or today's once shown, in `Documents/digest.json`: the phone's own, never in an Export. A digest time moved later then never shows today's twice.
- `useDigests`, from the root layout, plans the Daily Digests again at launch, after every burst of writes, on returning to the foreground and at midnight, so no mutation has to remember to.

## Days and time

- Care Events are dated by local calendar day, `occurred_on` as `'YYYY-MM-DD'` (ADR-0005). Use `localDay` and `shiftDays` from `src/core/dates.ts`, and `localNoon` where an API takes an instant, such as a date picker. Never `toISOString().slice(0, 10)`.
- Tests run under `TZ=Pacific/Auckland` (jest `globalSetup`, `src/test/timezone.js`), so a day computed through UTC fails. Build test dates with the local `Date` constructor when the day matters.
- Hermes reads a local time in a past year at today's offset, while iOS and `Intl` use that year's. Under `Europe/Istanbul` (+2 in 2000, +3 now), `new Date(2000, 0, 1, 9)` is 06:00Z, which a SwiftUI picker shows as 08:00. So a Date handed to native code or `Intl` is never a local time in a past year:
  - Settings' Digest time picker keeps to UTC (`environment('timeZone', 'UTC')`).
  - Its month names come from each month's 15th.
  - `localNoon` stays safe for recent days, since an hour either side of noon is still the same day.
- Check with `SIMCTL_CHILD_TZ=Europe/Istanbul xcrun simctl launch …`.

## Due-ness

- Due-ness is never stored. `evaluateCare` and `listNeedsAttention` (`src/core/care.ts`) derive it on every call from the Care Log, the effective schedule (ADR-0003) and the Season settings. They take `today` as a local calendar day, which tests pass explicitly.
- Both go through `forecastCare`, which reads the database once and evaluates any day. The Daily Digest planner (`planDigests`, `src/core/digest.ts`) asks it day after day.
- A Soil check (`soilCheck`, ADR-0011, spec #96) holds watering's due day to a quarter of the Season's interval after it (`checkedFor`), so Today, the Digest and the Web view follow by themselves.
- A Soil check is a Care Event like a Note, never a care type. It's Not dry yet in a Today card's ⋯ (SF Symbol `drop.halffull`) and under the log sheet's Mark as watered, both only while watering is Due. The log sheet's segments are its own `LOGGED` (the care types and Note), not `CARE_EVENT_TYPES`, and the timeline draws a check's dot as an outline.

## Routes

- After adding a file under `app/`, regenerate the typed-routes declaration (`npx expo customize tsconfig.json`, or start the dev server once), or `npm run typecheck` rejects the new `href`.
- A link into the app (`greenfriends://…`) reaches any route. No route writes on opening: the log sheet takes its `type` and `note` params as a preset, and saves only on a tap. Its `from` param says where it was opened from, for `care_logged` (Feature events, `docs/agents/expo-online.md`).

## Failures

- A screen that throws fails inside its own frame. The root Stack's `unstable_screenErrorBoundary` (expo-router, SDK 58) is `ScreenFailure` (`src/ui/EmptyState.tsx`), and every route under it takes it, a tab's screens and the sheets too: what went wrong and Try again, with the sheet's or the modal's own way out still working.
- The root Stack's default `title` is `''`: a screen that fails before it sets its own title would show its route's name.
- Boot (`migrate`, `seedSpecies`) runs at module scope in `app/_layout.tsx`, where no boundary reaches. `boot()` catches, and the layout shows `ScreenFailure` with a retry in place of the screens.
- The root layout's own hooks and its Stack sit above every route's boundary, so `app/_layout.tsx` exports `ErrorBoundary`, which expo-router puts around the layout: the same view, in place of the whole app.
- What fails away from any screen tells the owner in Settings, never the console: Sync through `SyncStatus`'s problem, the Daily Digests through `useDigestProblem` (`src/ui/useDigests.ts`), a `caution` line under the Digest time, with Open Settings when iOS has notifications off for the app.
- A form a core mutation refuses says why in an alert (`alertError`, `src/ui/Form.tsx`).
- `alertError` also records the error as a Crash report while the user shares them (`docs/agents/expo-online.md`, Sharing). Its title is one of `ERROR_ALERTS` (`src/core/allowlist.ts`), and a new one goes to the collector before the app (`docs/agents/collector.md`).
- `ScreenFailure` records the error it shows the same way, as a `crash`, and so do a fatal error and a rejected promise nothing handles (`src/ui/useSharing.ts`).

## Tests

- jest runs `src/**/*.test.ts`. Core tests run on a real, migrated, in-memory SQLite (`src/test/db.ts`) with the pinned two-Species catalog of `src/test/garden.ts`, whose intervals every expected due date follows.
- A component module can't be imported under jest (`@expo/ui`, expo-sqlite's asset, native modules, Reanimated). Logic worth a test lives in a plain module instead: core, `src/ui/words.ts` (the app's words) or `src/ui/formInput.ts` (a form's number checks and the schedule form's problems).
