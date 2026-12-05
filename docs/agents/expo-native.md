# Expo: native config, dependencies and builds

What sits under the JavaScript: generated native projects, our one native module, config plugins, the icon and splash, and dependency traps. Read it before editing `app.json`, `plugins/`, `modules/` or `package.json`'s dependencies. Store builds are `docs/agents/app-store.md`.

## Generated projects

- `ios/` and `android/` are generated (CNG). Never edit them; configure native behaviour in `app.json` and config plugins.
- Native modules (sqlite, notifications, sharing, crypto, secure-store) need a dev build, not Expo Go: `npm run ios`.
- These take a prebuild and a native build: a change to the native module, the icon or splash, a font face, a config plugin, or Reanimated's static flags in package.json.

## Dependencies

- Add with `npx expo install`, which resolves SDK-compatible versions.
- It can write `package.json` and then fail npm's resolution (observed 2026-09-22: `ERESOLVE` on `react-native-worklets`, a peerOptional of `expo-modules-core`), leaving `package-lock.json` untouched. Check `git diff package-lock.json`; never fall back to `--legacy-peer-deps`.
- `expo-modules-core` is imported as the transitive `expo` pins, not declared, for that reason.
- `react-dom` is pinned to the same version as `react` only so npm can resolve expo-router's transitive web peers (there is no web target, ADR-0001). Removing it reintroduces an `ERESOLVE` on install; bump it together with `react`.

## The native module (ADR-0010)

- Our own native code is a local Expo module under `modules/`, autolinked like a package. A module needs `expo-module.config.json`, a podspec and its Swift.
- `modules/photo-focus` (Swift, iOS only) is `findFocus(uri)`: the centroid of Apple Vision's attention saliency heat map over a prepared JPEG, returned as its Focal point (`Focus`, `src/core/photos.ts`).
- The simulator's Vision can't run the model: it throws, and with `usesCPUOnly` returns the same point for every photo, so the module leaves it to throw.
- Check points on the iPhone, or with a Mac command-line tool over the same request. Check framing on the simulator by stubbing `findFocus` from the inspector.
- How a screen uses the point is in `docs/agents/expo-ui.md`, Photos.

## Config plugins

- **Scene life cycle.** iOS 27 refuses to launch an app built with its SDK unless the app adopts the UIKit scene life cycle (the crash names `UIApplicationEvaluateRuntimeIssueForNoSceneLifecycleAdoption`). SDK 57's template doesn't, so `plugins/withSceneLifecycle.js` backports SDK 58's wiring: a scene manifest naming Expo's `EXExpoAppSceneDelegate`, and an `AppDelegate` that leaves the window and React Native's start to it. Delete the plugin when upgrading to SDK 58.
- **Notifications.** expo-notifications' config plugin runs on every prebuild without an `app.json` entry (one of Expo's automatic plugins) and adds an `aps-environment` entitlement, so the signing team needs the Push Notifications capability, which automatic signing adds. The app schedules local notifications only and never registers for push.
- **Fonts.** expo-font's plugin embeds a static face per weight (`docs/agents/expo-ui.md`, Type).

## The icon and the splash (ticket #29)

- Both are drawn from `assets/icon.svg`, whose header names each PNG beside it, what it's for and its two fills.
- Those fills, and the splash's backgrounds in app.json (`#000000` in dark mode), repeat colours from `src/ui/theme.ts`, since neither file can import them.
- `ios.icon` names the light, dark and tinted icons. Expo flattens a transparent light or tinted icon onto white, so only the dark one is transparent and the tinted one is white on black.
- The splash is the `expo-splash-screen` config plugin's, and expo-router hides it once the first screen is ready, so no code calls it.
- Judge the splash on a signed Release build. A Debug build holds it while Metro bundles and shows white for a moment after it. iOS won't draw the launch screen of an unsigned simulator build (`CODE_SIGNING_ALLOWED=NO`; SpringBoard logs `Security error -67056`), zooming a black screen instead, so sign one with `codesign --force --deep --sign -` first.
