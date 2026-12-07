# App Store

The App Store build is the local-only app (ADR-0012, spec #106): a build that carries no app token, so it has no Sync, no Pairing links and no Identify. The owner's own builds (the device recipe, with `.env.local`) carry the token and keep all three. `HAS_APP_TOKEN` in `src/ui/appToken.ts` is the switch.

## Store build

Each step ends where its check passes.

1. **Version.** Raise `ios.buildNumber` in `app.json` for every upload, since App Store Connect refuses a number it has seen. Raise `version` too for a new release.
2. **Prebuild.** `CI=1 npx expo prebuild --platform ios` whenever native config changed (`app.json`, plugins, a native dependency); it installs the pods too. Done when `ios/GreenFriends/Info.plist` shows the new `CFBundleVersion`.
3. **Checks.** `npx expo install --check`, then `npm run check`, both passing.
4. **Archive**, with `.env.local` unread and the source map kept:

   ```bash
   EXPO_NO_DOTENV=1 xcodebuild -workspace ios/GreenFriends.xcworkspace -scheme GreenFriends \
     -configuration Release -destination 'generic/platform=iOS' \
     -archivePath <scratch>/GreenFriends.xcarchive -allowProvisioningUpdates \
     DEVELOPMENT_TEAM=<team id> CODE_SIGN_STYLE=Automatic \
     SOURCEMAP_FILE=<scratch>/GreenFriends.jsbundle.map archive
   ```

   `SOURCEMAP_FILE` must be an absolute path. With it, `react-native-xcode.sh` writes Metro's map and Hermes's, composes the two into that file, and deletes both halves, so the app carries no map. Without it, no map is made and this build's Crash reports can't be read later. Done when the map exists and `find <scratch>/GreenFriends.xcarchive -name '*.map'` finds nothing.
5. **Token check.** Both counts must be `0`. Anything else means the token is in the bundle or the map: delete the archive and the map, and find out how `.env.local` got read.

   ```bash
   grep -ac "$(cat ~/.green-friends-app-token)" \
     <scratch>/GreenFriends.xcarchive/Products/Applications/GreenFriends.app/main.jsbundle \
     <scratch>/GreenFriends.jsbundle.map
   ```

   It prints a count per file, never the token. Hermes keeps ASCII strings as they are, so the hex token is found whenever it's there. The map holds the source text of every module, so it gets the same check.

   **Metro's cache.** Xcode's bundling phase runs Metro with `--reset-cache` (`react-native-xcode.sh`), so an archive never reuses a cached transform. A bundle made by hand with `npx expo export:embed` is different: without `--reset-cache` it keeps whatever the last bundle inlined, and after an owner build that is the token, even under `EXPO_NO_DOTENV=1` (seen 2026-10-16).

   **A dev server always has the token.** In development, `expo/virtual/env` reads the `.env*` files through a `require.context`, whatever `EXPO_NO_DOTENV` says. To see the App Store build's screens on the simulator, move `.env.local` out of the repo for the run and put it back after. Only production bundles, like the archive's, follow `EXPO_NO_DOTENV`.
6. **Source map**, into the private R2 bucket `green-friends-source-maps`, named by the build number (`<build>`):

   ```bash
   cd collector && npx wrangler r2 object put green-friends-source-maps/<build>.map \
     --file <scratch>/GreenFriends.jsbundle.map --content-type application/json --remote
   ```

   Done when `wrangler r2 object get green-friends-source-maps/<build>.map --file <scratch>/check.map --remote` gives a file `cmp` finds the same. The bucket has no binding in any Worker; `cd collector` is only for its installed Wrangler.

   - **Only store builds** go in. An owner build shares the build number but not the bundle, so the map doesn't fit its Crash reports (channel `owner`).
   - **The map of the archive that's uploaded** is the one to keep: archiving again under the same number makes a new bundle, so put its map again.
   - **The bucket stays private:** no r2.dev address and no custom domain (`wrangler r2 bucket dev-url get` and `wrangler r2 bucket domain list` say so). Reading it takes the Wrangler login or an API token with R2 read. The map holds the app's whole source and the build machine's paths. It was made with `wrangler r2 bucket create green-friends-source-maps`, which leaves both off.
7. **Upload**, once the app record exists in App Store Connect:

   ```bash
   xcodebuild -exportArchive -archivePath <scratch>/GreenFriends.xcarchive \
     -exportOptionsPlist <scratch>/ExportOptions.plist -exportPath <scratch>/export -allowProvisioningUpdates
   ```

   `ExportOptions.plist` is a plist dict with `method` `app-store-connect`, `destination` `upload` and `teamID` `<team id>`; write it to the scratchpad when needed. With `destination` `export` instead, the same command only writes the `.ipa`.

   **The agreement.** An export that fails with `PLA Update available`, followed by `No signing certificate "iOS Distribution" found`, means Apple has a newer Program License Agreement than the account holder accepted. It stops Xcode from creating the distribution certificate. The owner accepts it at developer.apple.com, under Account, and then the export goes through (seen 2026-10-16).
8. **TestFlight.** The build shows in App Store Connect's TestFlight once processed; install it from TestFlight on the owner's iPhone to check it. Then put the owner's own build back on: a store or TestFlight build hides Sync there, though the key and status stay.

## Reading a Crash report

A Crash report's frames are `function@line:column` positions in the Hermes bytecode (`src/core/sharing.ts`), and a release build's function names are mostly minified. `npm run symbolicate` turns them into the source file, line and function, with the map of the build that sent them. It's Metro's own `metro-symbolicate`, pinned to the version Metro uses: raise the two together.

1. **The map.** For a store build, get it from the bucket by the report's `build`:

   ```bash
   cd collector && npx wrangler r2 object get green-friends-source-maps/<build>.map \
     --file <scratch>/<build>.map --remote
   ```

2. **The frames, one a line**, on standard input. The email's top frames go in as they are. The SQL API's `frames` blob is one string with escaped newlines, so un-escape it first (`jq -r '.data[0].blob14'`); from See what's sent, take the strings out of the `frames` list:

   ```bash
   npm run --silent symbolicate -- <scratch>/<build>.map < <scratch>/frames.txt
   ```

   Each line comes out as `file:line:function`, the file from the repo's root, such as `/node_modules/react-native/Libraries/Renderer/implementations/ReactFabric-prod.js:3636:renderWithHooks`. Give it frames, not a whole JSON document: it rewrites anything shaped like a position and eats the quotes around it.

- **The map has to be that build's.** Another build's map gives an answer that looks right and isn't: a neighbouring function in the right file, or the wrong file.
- **Owner builds' reports** (channel `owner`) have no kept map, unless that build was made with `SOURCEMAP_FILE` set too.

## App Store Connect state

These are the choices behind the listing (spec #106), so a change to the app keeps them true:

- **App Privacy** (from 1.1, ADR-0013, spec #113): Data Not Linked to You, nothing used for tracking. The label is set per app, not per version, so it changes when 1.1 is submitted; until then App Store Connect still says Data Not Collected, which is 1.0's. Opt-in data is still declared: the optional-disclosure exception needs an account name.
  - **Usage Data › Product Interaction**, for Analytics.
  - **Diagnostics › Crash Data** and **Other Diagnostic Data**, for App Functionality.
  - Each answer is "not linked to the user's identity" and "not used for tracking". Data Linked to You would need an ID per install, and the app sends none.
  - The privacy manifest (`ios.privacyManifests` in `app.json`) declares the same three types, so Xcode's privacy report matches the label. A new event or field means changing the allowlist, `/privacy` (whose test checks that it names every event and field the allowlist takes) and, if it's a new kind of data, this label and the manifest together.
- **Export compliance:** answered by `ITSAppUsesNonExemptEncryption` (`ios.config.usesNonExemptEncryption: false`). The only encryption is expo-crypto's AES, through CryptoKit, which is the operating system's.
- **Availability:**
  - Northern-hemisphere storefronts only, while the growing-month range defaults to March–October.
  - No Mac and no Apple Vision Pro, since neither is tested.
  - iPhone only (`supportsTablet: false`) on iOS 26 or later (`ios.deploymentTarget`).
- **Listing URLs:**
  - The Privacy Policy URL is `https://your-green-friends.com/privacy`, set under App Privacy, and it can change at any time.
  - The Support URL is `https://your-green-friends.com/support`. It's part of each version, so a change waits for the next one.
  - Build 1.0.0 (2) links About to the workers.dev address, which stays up for it (docs/agents/web.md).
- **Releases** are manual. Phased release only applies to updates (1.0 reaches everyone at once), so each update after 1.0 turns it on. Crash reports come from Xcode Organizer.
