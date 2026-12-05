# Expo: the Garden's data

How the schema, Export and Import, the Species catalog and the Care Guides change. Read it before editing `src/db/schema.ts`, a migration, `src/core/export.ts` or `import.ts`, `scripts/species/` or `assets/care-guides.json`. The format itself is ADR-0002.

## Schema changes

1. Edit `src/db/schema.ts`.
2. Run `npm run db:generate` and review the new SQL in `drizzle/`.
3. Run `npx jest --clearCache`. The SQL is inlined into `drizzle/migrations.js` at transform time and jest caches the result, so an edited or regenerated migration otherwise runs stale in tests ("no such table").

- Every user-data table carries a client UUID `id`, UTC ISO-8601 `created_at` and `updated_at` written only by core mutations, and a `deleted_at` tombstone in place of a physical delete (spec #8). Export and Import merge on exactly these.
- Migrations are forward-only. The schema version is SQLite's `PRAGMA user_version`, the number of migrations applied, and every Export's header carries it.
- An Import runs the migrations on an older Export's rows too, in a database holding nothing else (no Species catalog). A data migration must not depend on the catalog.
- There are no indexes: at 50 plants and two years of Care Events every read a write triggers takes under 25 ms (below).

## Export and Import

- `buildExport` (`src/core/export.ts`) builds an Export's zip in memory with fflate from the rows and the photo files read through `PhotoFiles`. The share sheet offers it and Sync uploads it. It's plain JavaScript, so seam tests open the very zip that would be shared.
- Import (`importExport`, `src/core/import.ts`) takes the picked zip's bytes, checks all of it before writing any of it, writes its photos through `PhotoFiles.write`, and merges row by row, the newer edit winning.
- Import takes a second, empty database to bring the Export's rows up to the current schema in: `withScratchDb` (`src/db/client.ts`) opens one in memory, tests pass `emptyDb()` (`src/test/db.ts`).
- A photo row's filename is held to `<its id>.jpg` (`validatePhoto`), which keeps an imported file inside the photo folder.
- The document picker is expo-file-system's `File.pickFileAsync`, not expo-document-picker.
- The shared zip stays in `Caches/export/` until the next Export replaces it: once the share sheet closes, it may still be on its way somewhere.

### What it costs

Measured on the simulator's dev build with Gardens in memory (2026-12-05), in ms:

| Garden                            | `evaluateCare` | `planDigests` | `buildExport`, no photos | `buildExport`, with photos |
| --------------------------------- | -------------- | ------------- | ------------------------ | -------------------------- |
| 8 plants, 71 Care Events          | 2              | 5             |                          | 116 (2.7 MB)               |
| 50 plants, 6,400 Care Events      | 9              | 21            | 690                      | 1,440 (19 MB)              |
| 200 plants, 64,000 Care Events    | 54             | 101           | 8,500                    | 10,700 (26 MB)             |

- `buildExport` runs in one go on the JS thread: fflate deflating export.json and checksumming the photos, in JavaScript. A lower deflate level saves a fifth at most.
- Settings puts its spinner up before an Export starts. Sync builds one 2 s after each burst of writes, and the JS thread answers no tap until it is done.
- If Gardens grow past the middle row, feed fflate's `Zip` in pieces with a pause between them; `buildExport`'s `ponytail:` marker says so.

## The Species catalog

1. Edit `scripts/species/curated.json`. IDs are Wikidata QIDs, append-only (ADR-0004).
2. Bump its `version` whenever species content changes.
3. Run `npm run species:build`.

- Never hand-edit `assets/species.json` or `assets/species-index.json`. The app reseeds the read-only `species` table when the bundled version is newer.
- Pet toxicity is `true`, `false` or `null` (unknown, no badge), by the rule in `scripts/species/build.ts`'s header: a reference listing the Species or its genus, or a relative sharing its toxic principle; never by guess (#53).

### The name index (ADR-0007)

- The build also writes Identify's name index, `assets/species-index.json`: each Species' names and GBIF keys (Wikidata's P14607, else GBIF's match on its P225 name, plus that taxon's GBIF synonyms), and the `aliases` in curated.json, → QID.
- An alias is a Pl@ntNet or GBIF name, or a second common name the Species search falls back to (only one no other catalog Species goes by).
- A Species' own name beats another's synonym. A name two Species claim alike fails the build, naming both QIDs, until an alias settles it.
- `foldName` in `src/core/identify.ts` and in `scripts/species/build.ts` must fold a name the same way.
- The index is its own asset, never columns in `species`: a change to it needs no migration, reseed or `version` bump, and the Web view never loads it.

## Care Guides (ADR-0008, spec #48)

- A new Species also needs its entry in `assets/care-guides.json`: a Care Profile, care notes only where it differs, and a Fun fact in our own words with its Wikipedia `funFactSource`.
- The file is hand-edited and reviewed, not built. `src/core/careGuide.test.ts` enforces its rules: references resolve, and no days, weeks or months in profile or care-notes text.
