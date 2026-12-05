# Web view

`web/` is Sync's read-only Web view (ADR-0006, spec #35): a Vite + React single-page app at `/app/` (`web/app/index.html`) that opens the latest Snapshot in the browser. The same package serves the site around it: the landing page at `/`, and the privacy and support pages. It's its own npm package, like `relay/`: root `npm test` and `npm run typecheck` leave it out (`tsconfig.json` excludes it), root `npm run lint` covers it.

## How it works

- It imports the app's own `../src/core`, `../src/db`, `../drizzle` and `../assets/species.json` directly (no workspace, ADR-0001). drizzle-orm and fflate resolve from the root `node_modules`, so `web/` never installs its own copy. `vite.config.ts` turns each `drizzle/*.sql` into a string, as babel's inline-import does for the app, and lets the dev server read one level up.
- `web/src/garden.ts` (`openGarden`): a sql.js database through drizzle-orm's `sql-js` driver, migrated by the app's `migrate`, seeded with the bundled catalog (an Export never carries it, ADR-0002), and the Snapshot's Export run through `importExport`, photos held in memory, a second sql.js database as scratch. Core reads it as it reads the phone's. `Garden.photoUrl` gives a photo its address in the page the first time it's asked, and `Garden.close` revokes those addresses and closes the database.
- `web/src/snapshot.ts`: the key from a Pairing link's `#k=` (32 bytes), kept in IndexedDB and then cleared from the address bar (a browser that won't keep it keeps the link instead); ids and the AES key from `deriveSyncKeys` over WebCrypto; `GET /gardens/:id` from `RELAY_URL` (`src/core/sync.ts`, shared with the phone), opened as `iv | ciphertext | tag`. Every read carries `?at=<now>`, an address of its own, so no browser answers it from a Snapshot it kept (a `cache` mode would add headers and a CORS preflight). The page follows the phone (spec #99, `useFollow` in `App.tsx`): when the tab comes back into view or the browser back online, and every 30 s while it shows, `snapshotVersion` asks with `HEAD` which upload is the latest (its `ETag`, else its date), and a different one is opened and swapped in place, on the same page with the Garden's search kept; the old Garden is closed (`Garden.close`) once the new one shows, by a ref rather than an effect cleanup, which StrictMode runs on a Garden still shown. A check that fails keeps the Garden and adds "couldn't check for changes" to Synced. Synced says how long ago (`syncedAgo`, `src/ui/words.ts`, as Settings' Last synced does), with the full date as its `<time>`'s title; each check moves it on, and the redraw moves Today to the next day at midnight.
- Screens (`web/src/screens.tsx`), each one page beside the sidebar (spec #72, `main.page`, up to 80rem and a size container its layouts measure, so they fold by the page's width, not the window's). Today: the date, then how many plants need you as the heading over their cards (each care Due on two lines, so every card keeps one shape), then Coming up (`web/src/calendar.tsx`), two weeks from this week's Monday as a table, what was done on past days (never a Note or a Soil check), what's Due or Overdue on today, and what comes Due after, each item a link whose accessible name is its full words; below 64rem its names take two lines instead of the photos, and below 40rem it's a list of the days that hold something, but today, whose cards sit just above. What it plans is `web/src/plan.ts` (`planDays`, pure, a vitest suite): core's `forecastCare` for the first Due day, then repeats at the interval of each day's Season (`effectiveSchedule`, `seasonOn`), as if each care is done on its day. The Garden at `#/garden`, a grid of square photos across the page (spec #61) under All | Needs you, a search by name (`/` reaches it) and S | M | L, which the browser keeps in `localStorage` where it can. Each plant on a page of its own at `#/plant/<id>`, under breadcrumbs back to the Garden, its status first (spec #76): its names, then the Care card (each care type's interval, status and last done, three abreast where the card is 40rem; Schedule, Pot, Something wrong?), the Care Guide and the Care Log, with the photo in a sticky 20rem rail at 4:5 from 56rem; below, one column with the photo as a 16:9 band after the Care card. `#/plant/<id>/guide` is the same page scrolled to its Care Guide. They share `web/src/frame.tsx`: `Breadcrumbs`, `Section` (a Young Serif heading with a quiet note beside it, on space rather than a rule) and `Toggle` (an outlined toggle). They're read with core's own reads and the app's words from `src/ui/words.ts`, which imports nothing from React Native so both can use it. The Care Guide (spec #48, `web/src/guide.tsx`) is a sheet (spec #76): watering and fertilizing advice by Growing | Dormant in an outlined table, each Season's months from the garden's Settings and Now on today's (a garden Growing all year has no Dormant column; the intervals are the Care card's), then an outlined sheet of rows on the same label column; the Symptoms at `/symptoms` sit in two columns and one at `/symptom/<id>` is a Cause | How to tell | What to do table, read with core's `readCareGuide`, `symptomCauses` and `causeFact` over the bundled `assets/care-guides.json`; read-only, so no Log it as a Note. They sit in a shell (`App.tsx`, spec #41): a sidebar with the app's mark, Today and Garden with their counts, and Synced ("Synced 2 min ago") at its foot, folding into a top bar below 60rem. `web/src/icons.tsx` draws the app's icons (spec #57): Phosphor's, from `@phosphor-icons/react`, with the phone's mapping and names by meaning (`src/ui/Icon.tsx`), each care type filled in its hue and the Care Guide's Regular, `aria-hidden` beside their words; then the plant's initial on Ecru for a plant without a photo, as on the phone, and the mark from `assets/icon.svg`. The type is Nunito Sans with Young Serif titles (the screen's `h1`, section headings, empty states, a cause's name, the name beside the mark), bundled from `@fontsource-variable/nunito-sans` and `@fontsource/young-serif` (Latin subsets load by `unicode-range`), never a font CDN, on the scale below (Type scale), 17 px body; the app uses the same faces, embedded (docs/agents/expo.md). Its colours are `src/ui/theme.ts`'s, mirrored as CSS custom properties in `web/src/app.css`: change theme.ts, then app.css, including theme.ts's three radii (`--radius-surface`, `--radius-inner`, `--radius-pill`). Each surface has one reason (spec #76): an outline (`--outline`) groups, a fill selects, a tint (`--now`) is now, and each page's one hero (the Care card, Today's cards, the Garden's search) takes `--raised` on `--hero-outline` with `--hero-shadow`; only the calendar's today keeps the phone's two-part shadow, in light mode. Nothing else is white or casts a shadow. The sidebar's `nav` rules are scoped to `.sidebar`; any other `nav` (the breadcrumbs) starts plain.
- A Snapshot with a newer `schema_version` throws `NewerExportError` (`src/core/import.ts`), which the page shows as "This page needs an update". So the Web view deploys from the same commit as each app release.
- Open in Green Friends (hidden where the pointer can hover) hands the key to the app as `greenfriends://pair#k=…`, so a new phone pairs and restores from the Web view. After Reset sync the old key's garden is gone, and the page says No Garden found.
- A Pairing link pasted into an open tab changes only the fragment, which reloads nothing, so the page loads again on a `hashchange` carrying a key. Only the latest load shows: an earlier one that finishes later is closed unseen.
- While it opens the page says Opening your Garden…, after half a second. A Snapshot that won't open says why (No connection, the relay's HTTP status, or the import's own words) over Try again, which loads again; a screen that throws while drawing says the same (`GardenBoundary`), and its Try again reloads the page.
- Each screen names the tab after its `h1` ("Monty · Green Friends"). Going back returns to where the page was left: `web/src/route.ts` keeps each history entry's scroll position under an id in its state (`history.scrollRestoration` is `manual`), and a link starts at the top. The Garden's search and All | Needs you are the shell's, so a plant's page and back keeps them.

## Type scale

The steps are the `--text-*` properties at the top of `web/src/app.css`, a step up from the phone's for a desk's reading distance (spec #72; weights from spec #57). Young Serif has one weight, 400, which reads as heavy as a Bold title; Nunito Sans's round letters look lighter than their number, so 600 is as heavy as the rest needs. Secondary lines are quiet rather than small, and running text stops at 65ch.

| Step      | Size          | px  | Face        | Weight | Use                                           |
| --------- | ------------- | --- | ----------- | ------ | --------------------------------------------- |
| title     | `--text-xl`   | 36  | Young Serif | 400    | a screen's title                              |
| section   | `--text-lg`   | 24  | Young Serif | 400    | a section's heading, empty states             |
| title3    | 1.2rem        | 19  | Young Serif | 400    | a cause's name                                |
| date      | `--text-md`   | 18  | Nunito Sans | 400    | Today's date                                  |
| brand     | `--text-base` | 17  | Young Serif | 400    | the name beside the mark                      |
| headline  | `--text-base` | 17  | Nunito Sans | 600    | plant names, a Care Guide card's subheading   |
| body      | `--text-base` | 17  | Nunito Sans | 400    | everything else                               |
| secondary | `--text-sm`   | 15  | Nunito Sans | 400    | quiet lines                                   |
| label     | `--text-xs`   | 14  | Nunito Sans | 600    | counts, badges, a row's second line, days     |
| emphasis  | inherit       |     | Nunito Sans | 600    | Overdue and Due today, links, the chosen tab  |

## The landing page

`web/index.html` is the public landing page at `/`, built by Vite as the second input in `vite.config.ts`, beside `app/index.html`. It's static HTML with no JavaScript but `old-links.js` and `contact.js`, both files in `web/public/`, since no page may carry a script of its own (see Headers), and `web/src/landing.css`, which bundles the same Nunito Sans and Young Serif as the Web view and repeats `src/ui/theme.ts`'s colours.

- **Its words** repeat the App Store listing's claims: 458 Species, the Daily Digest, Care Guides and Symptoms, and no account, ads or tracking. It never mentions Sync, the Web view or Identify, which the App Store build doesn't have (ADR-0012). Change it when the listing or the catalog's count changes, and before a release that sends anything off the phone (ADR-0013).
- **Its images** live in `web/public/`: the App Store screenshots as WebP in `screens/` (600 and 800 px wide, `srcset`), `og.png` (1200 × 630, the social card), `favicon.svg` (`assets/icon.svg` on a rounded ground), `apple-touch-icon.png`, `icon-512.png` and Apple's own `app-store-badge.svg`, unaltered as Apple's badge rules require.
- **Search:** each page names its canonical `your-green-friends.com` address, since workers.dev serves the same files. `robots.txt` points at `sitemap.xml`, which lists `/`, `/privacy` and `/support`. The Web view is `noindex`. The App Store ID, `6823550934`, is in the Smart App Banner meta, the JSON-LD and every Download link.

## Commands

```bash
npm --prefix web ci          # the Web view's own dependencies (root npm install doesn't reach them)
npm run web:test             # vitest in Node: the smoke test (a phone's Export opened through sql.js), Coming up's plan, the Care Guide rendered to markup, and the Snapshot's opening
npm --prefix web run typecheck
npm --prefix web run dev     # vite: the landing page at /, the Web view at /app/; it reads the deployed relay, whose CORS allows only the deployed origin
npm run web:deploy           # typecheck, tests, vite build, then wrangler deploy, by hand (no CI deploys)
```

`/app/?sample` on the dev server opens a made-up Garden instead (`web/src/sample.ts`): 12 catalog plants, six with photos cropped from the App Store screenshots (`web/src/sample-photos/`), Care Logs laid out from today so 4 need care in either Season, and no relay asked. `import.meta.env.DEV` keeps it and its photos out of the deployed build.

It lives at `https://your-green-friends.com/app/`: static assets on a Worker (`web/wrangler.toml`), first deployed 2026-09-26.
- **The domain** is a Cloudflare Registrar zone on the same account. Since 2026-10-16 it's a custom domain on that Worker, declared in `routes`.
- **The workers.dev address stays on** (`workers_dev = true`): `https://green-friends.gariasf.workers.dev` serves the same files. Build 1.0.0 (2)'s About link and every Pairing link made before the move point there.
- **Why workers.dev at all:** spec #35 planned `*.pages.dev`, but Cloudflare now backs a new Pages project with Workers static assets on the account's `workers.dev` subdomain.

The origin is the relay's `ALLOWED_ORIGIN` and the base of the phone's Pairing link (`WEB_VIEW`, `src/ui/useSync.ts`). A Pairing link still points at `/#k=…`, as every one made before the Web view moved to `/app/` does: the landing page's `old-links.js` sends a fragment that starts `#k=` or `#/` on to `/app/`, on load and on `hashchange`, so it must stay. A browser paired before the move that opens `/` with no fragment now gets the landing page; `/app/` finds its kept key. Change all three together, then deploy the relay. A browser paired at the old origin has to open a new Pairing link: the key is kept per origin, and the relay answers only one.

## Headers

`web/public/_headers` sets what the Worker answers with, for every page:

- **Content-Security-Policy:** scripts, styles and fonts from this origin only (plus `'wasm-unsafe-eval'` for sql.js), images from it, `blob:` (the Garden's photos) and `data:` (the landing page's check mark), requests to it and the relay, and no framing. So no page carries an inline script or a `style` attribute in its HTML, and a new origin to load from goes in this file first. `web/src/headers.test.ts` fails if the relay named here isn't `RELAY_URL`, or if a page gains an inline script.
- **`/assets/*`** is immutable for a year: Vite names those files by their content. Everything else is checked on each visit.
- `wrangler dev` applies the file, the Vite dev server doesn't.

The same origin serves the App Store's privacy policy (`/privacy`) and support page (`/support`), spec #106.
- **The files:** plain HTML in `web/public/` with `pages.css`, copied into `dist/` as they are.
- **The contact address** is never in the HTML: each link carries `data-user` and `data-domain`, and `web/public/contact.js`, loaded by all three pages, joins them into its `mailto:` (and its text, where that reads "… at … dot com"). Cloudflare's Email Address Obfuscation doesn't rewrite what a Worker serves, so this is the site's own. The footer's Contact falls back to `/support` without JavaScript. Workers static assets answer `/privacy` with `privacy.html`.
- **The links:** About links to `/privacy` through `WEB_VIEW`, and App Store Connect holds both addresses, so a new origin means new URLs there too.
- **Old addresses:** every app version keeps its link, so the old origin's pages stay up.

## House rules

- `react` and `react-dom` are pinned to the root's version; bump all four together.

- The key never leaves the browser but through Open in Green Friends, a link to the app on the same device: no request carries it, nothing logs it, and the page sends no referrer.
- A browser check needs a Snapshot on the relay. Seed a throwaway garden from Node (core's `buildExport`, sealed with WebCrypto under a random key), open its link, then `DELETE /gardens/:id` with its write token.
