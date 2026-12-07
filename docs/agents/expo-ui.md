# Expo: screens and components

How the phone's screens are built: navigation, sheets, forms, colours, type, icons, photos, motion and accessibility. Read it before changing anything a user sees or touches. The rules every change meets are in `docs/agents/expo.md`.

## Navigation (spec #22)

- `app/(tabs)/_layout.tsx` is iOS's tab bar (`NativeTabs` from `expo-router/native-tabs`, SDK 58) over Today, Garden and Settings, each tab a Stack of its own under a large title.
- Everything else (a Plant screen, its sheets, Edit plant, Archived, New plant) lives in the root Stack above the tabs. Its back buttons are chevrons only (`headerBackButtonDisplayMode: 'minimal'`); otherwise a screen over the tabs is labelled "(tabs)".
- See what's sent is the one screen pushed inside a tab's own Stack, Settings': the tab bar stays, and its back button reads Settings.
- A tab's screen is a ScrollView first of all, with `contentInsetAdjustmentBehavior="automatic"`, so the large title collapses as it scrolls and a tap on the tab scrolls back up. NativeTabs' scroll-to-top doesn't work with FlatList.
- Settings is `@expo/ui`'s SwiftUI `Form` instead, in a `Host` filling the screen. UIKit and react-native-screens find a scroll view down the chain of first subviews, and there they reach the Form's collection view as they reach a ScrollView's (checked with lldb on #28), so its large title and scroll-to-top work the same.
- NativeTabs gives each tab a `SafeAreaProvider` of its own, so inside a tab `useSafeAreaInsets().bottom` already clears the tab bar.
- NativeTabs' Badge shows whenever it holds words, whatever its `hidden` says, so the layout renders it only while needed.
- The tab bar takes SF Symbols or images only, so its icons are template PNGs in `assets/tabs` (1x to 3x, selected and not), rendered from `@phosphor-icons/core` at 26 pt.

### The Plant screen's photo (spec #61, ticket #64)

- A Plant screen with a photo starts it at the screen's top edge: `headerTransparent`, the ScrollView's `contentInsetAdjustmentBehavior="never"`, and its bottom padded by the safe area. A plant without a photo keeps the ordinary opaque bar.
- The bar stays transparent. Its `headerBackground`, an `Animated.View` in `background`, fades in over the last 48 pt of the photo from `useScrollOffset`. The bar takes the plant's name once the scroll passes the photo's height less `insets.top` and the bar's 44 pt.
- The photo drifts at half speed as it scrolls up and stretches from its foot when pulled down (`heroDrift`, `heroStretch` in `src/ui/motion.tsx`).
- The name over the photo is a sibling of the photo's Pressable, not its child, so VoiceOver reads it as the header, apart from Replace photo. The name takes touches (no `pointerEvents="none"`), or the accessibility audit flags it as inaccessible text.
- Replace photo is the camera beside the name (#103): Phosphor's Camera on `onPhotoButton`, a 44 pt target. The photo still replaces itself on a tap, `accessible={false}`, so VoiceOver hears one button. A plant without a photo has the camera on its initial's corner, inside Add photo.

## Sheets

- The log sheet and a Care Event's edit sheet are routes presented with the shared `SHEET` options in `app/_layout.tsx`: a native `formSheet` sized to its content, with a grabber, opaque because the iOS 26 glass default turns dark under the dimmed screen.
- Each is titled with the plant's name, its task beneath it ("Log care", or the Care Event's type), and carries a `CloseButton` (`src/ui/Form.tsx`; spec #92).
- A screen pushed from a sheet lands beneath it, so a sheet moves on with `router.replace`.
- A sheet's content is a `SheetBody` (`src/ui/Form.tsx`): a ScrollView capped at the window's height less the safe areas, so the sheet still fits its content and, at the largest text sizes, scrolls and clears the keyboard (#90). react-native-screens sizes a `fitToContents` sheet from its children, so a scrolling one needs that `maxHeight`, never `flex: 1`.

## Forms (spec #22)

- Every text input is a `Field` (`src/ui/Form.tsx`): its label above it (for a search field, the heading over it), never a placeholder in its place; its unit a `suffix`; a Done bar on number pads.
- New plant's Add sits in its header, greyed until the plant can be added, and the form's first line says why. Edit plant is a modal like it, its Save greyed until something changes (spec #92).
- A modal form's Cancel and confirm are iOS's own bar buttons (`unstable_headerLeftItems`, `unstable_headerRightItems`, experimental in SDK 58), so they take iOS 26's glass and padding: Cancel plain in ink (`MODAL_FORM`, `app/_layout.tsx`), the confirm prominent in `colors.confirm` (`confirmItem`, `src/ui/Form.tsx`).
- A plant's care schedule is edited through `useCareSchedule` (`src/ui/CareSchedule.tsx`), which Edit plant and New plant share.
- They share their Species pickers too (`SpeciesSearch`, `src/ui/SpeciesPicker.tsx`). The search ranks in core (`searchSpecies`, `src/core/species.ts`) and, where no Species' own name matches, falls back to the names in Identify's name index (`otherNames`: former scientific names and second common names, so "Sansevieria" finds the snake plant, #98).
- Numbers are checked in the form, in its own words, before the core, whose messages are written for developers: `wholeNumber`, `potSizeProblem` and `scheduleProblem` in `src/ui/formInput.ts`.
- A form with changes asks before it goes (#90): `useConfirmDiscard` (`src/ui/Form.tsx`) over `usePreventRemove`, imported from `expo-router/react-navigation` in SDK 58. While it prevents, expo-router refuses every removal, the blocked action dispatched again included, so Discard goes on through the callback's `repeat()` and `leave` calls the hook's `disablePrevention()` first. It also holds back a sheet's or a modal's swipe (react-native-screens' `preventNativeDismiss`) and a pushed screen's back swipe. It returns `leave`, which a form calls once its work is saved; a plain `router.back()` after a save would be asked about too.

### When it happened

- Every "when did it happen" is a `WhenPicker` (`src/ui/Form.tsx`): Today, Yesterday and Earlier… chips, and `@expo/ui`'s SwiftUI `DatePicker` in its compact style behind Earlier… (spec #84).
- The picker waits behind a chip because it writes the date in the device region's format ("28 Sep 2026"), which SwiftUI's `locale` environment doesn't change.
- Earlier… picks two days ago, the first day neither chip covers, so the lit chip, the picker and the saved day always agree (#90). The picker shows whenever the day is neither chip's.

### `@expo/ui` gotchas (SDK 58)

- A `Host` inside a `flexWrap` row loses its place, so it sits beside whatever may wrap, never within it.
- The community `datetime-picker` drop-in only matches its content vertically and collapses in a row. Use `Host matchContents` around the SwiftUI view.
- An inline `Host` needs `ignoreSafeArea="all"` (as Expo's own community wrappers pass), or its content rides up by the keyboard's inset while a sheet's keyboard is up.
- `Host`'s `seedColor` takes `colors.tint` as it is: Expo's colour conversion resolves a `DynamicColorIOS` per appearance, so no hex is needed.
- SwiftUI views (Settings' Form, the date picker) draw with SwiftUI's own type and colours.

## Colours

`src/ui/theme.ts` is the only file holding colour values. The app icon and splash repeat a few (`docs/agents/expo-native.md`), and the Web view mirrors them in `web/src/app.css`, `web/src/landing.css` and `web/public/pages.css`, which `web/src/theme.test.ts` holds to theme.ts. All follow light and dark mode natively.

- **Ground and surfaces** (spec #61): a warm ground from Ecru's hue for `background`, `surface` and `raised`; the raised surface for sheets (spec #84).
- **Ink:** a warm `secondaryLabel` in light mode (iOS's reads 3.3:1 on a light ground); iOS semantic colours for fills, separators and the other labels.
- **Palette** (ticket #34): Dark Medici Blue as the tint; Ecru as `tintSoft`, never behind tinted text (2.46:1); a paled tint as `tintFill` behind a picked chip, under ink (spec #92); Olive Ocher as the sun. Each but Olive Ocher is a `DynamicColorIOS` with a dark shade picked for dark mode's contrast.
- **Care hues:** muted from the palette (slate blue, khaki, a softer Hay's Russet; prototype/care-icons, variant D), so the filled care icons don't read as emoji.
- **Status:** the palette's too, quieter than iOS's red and orange. `caution` (overdue care, toxicity) is Hay's Russet, `dueToday` is the tint. Each is words only (no coloured edges or borders) and at least 4.5:1 for a status line.
- **Danger:** iOS's systemRed in its light Increase Contrast shade (the default reads 3.5:1 on a card, ticket #30), for destructive actions only.
- **Confirm:** Medici's light shade in both modes, under iOS's white label. iOS blends a prominent bar item's label with the glass, so a dark label on dark mode's paler tint read 1.9:1. Measure a header item's contrast from a screenshot, not from its colours.
- **Navigation theme:** in hex, picked by `useColorScheme()`, since parts of the navigation library compute with its colours.
- React Native draws text black in either appearance, so every `Text` takes a `text.*` style or a colour from `colors`.

## Grounds and radii (spec #61)

- A screen sits on `background`. A group of rows or a banner is flat on it in `surface`.
- What you act on is raised by `useRaised()`: Today's first card, the most Overdue, and the Plant screen's tiles. Today's other cards are outlined on the surface (spec #84).
- `useRaised()` is a warm two-part `boxShadow` in light mode and the lighter `raised` surface in dark mode. A raised view never sets `overflow: 'hidden'`, which on iOS clips its shadow.
- Settings' Form sits on the ground through `scrollContentBackground('hidden')` and `background`, its rows on the surface through each Section's `listRowBackground`.
- Three radii, and no screen sets a radius literal (the Form keeps SwiftUI's own):
  - `radius.surface` (24) for a surface on the ground. The Garden grid's photos, on the ground, take it through `PlantPhoto`'s `radius`.
  - `radius.inner` (12, the surface's less its 12 pt padding) for a photo or a control.
  - `radius.pill` for chips, badges and anything round.
- theme.ts also holds the spacing steps (`space`), the target, pressed and grouped-list styles, and `accessibilitySize`, the font scale past which a row of controls stacks.

## Type (spec #57)

Nunito Sans for the text, Young Serif for the titles, embedded by expo-font's config plugin in app.json: a static face per weight, since SDK 57 draws no variable font. Adding a face takes a prebuild.

- `font.*` holds the faces as family plus weight plus style. React Native finds a face by all three, and a PostScript name as the family falls back to the regular face and drops the italic.
- `text.*` holds the six steps, each with its colour. `headerFonts` goes in every Stack's `screenOptions`.
- No screen sets `fontWeight` or `fontFamily` itself; it spreads `text.*` or `font.*`.
- `font.code` is iOS's Menlo, for raw JSON only (See what's sent).
- Sizes are the Web view's where they can be (28, 22, 15, 13), in set B's weights (ticket #54): SemiBold 600 for what stands out, Regular 400 for the rest.

| Step        | Size | Face        | Use                                                                                                                                 |
| ----------- | ---- | ----------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| large title | 34   | Young Serif | a tab's navigation bar (Today, Garden, Settings)                                                                                    |
| nav title   | 17   | Nunito 600  | a pushed screen's or a sheet's navigation bar                                                                                       |
| title1      | 28   | Young Serif | a plant's name on its screen                                                                                                        |
| title2      | 22   | Young Serif | a section's heading, a sheet's title, a Care Guide card's heading, a cause's name, an empty state; a tile's value in Nunito 700 (`font.bold`) |
| headline    | 17   | Nunito 600  | plant names in a card, form headings, a button's label                                                                              |
| body        | 17   | Nunito 400  | everything else                                                                                                                     |
| subheadline | 15   | Nunito 400  | second lines; 600 (`font.semibold`) for a care row's label                                                                          |
| footnote    | 13   | Nunito 400  | statuses, badges and "Last …" lines; 600 where they stand out                                                                       |

## Icons (spec #57)

- Icons are Phosphor's, drawn by `Icon` (`src/ui/Icon.tsx`), which names them by meaning (`water`, `pest`, `next`…) and hides them from VoiceOver. The Web view's `web/src/icons.tsx` keeps the same mapping.
- `Icon` imports each from its own file (`phosphor-react-native/src/icons/…`): the package's index is all of Phosphor, and Metro doesn't tree-shake it.
- Care types draw filled in their hue, every other icon Regular (#55, variant D on `prototype/quiet-icons`). An icon whose words already say it is left out: the toxicity badge and the pet warning are words only.
- A Care Event type's icon and hue live in `CARE_COPY`, and `CareSymbol` draws them (`src/ui/CareEvent.tsx`).
- Today's ⋯ menu is SwiftUI's and keeps SF Symbols (`systemImage`).

## Words

The app's words for care and dates (`CARE_WORDS`, `plural`, `dayLabel`, `tileValue`…) live in `src/ui/words.ts`. It imports nothing from React Native and nothing through `@/`, so the Web view's build reads the same file and says the same.

## Photos

- The Garden is a grid of photos (spec #61, ticket #65): two columns sized from `useWindowDimensions`, one at `accessibilitySize`. Each cell is a Pressable button VoiceOver reads as its name and scientific name. `PlantRow` stays for Archived.
- A plant without a photo shows its initial in Young Serif on a paler Ecru, `photoPlaceholder` (`PlantPhoto`, `Initial` in `src/ui/Photo.tsx`).
- Every frame of a photo centres on its Focal point through core's `framePosition` (spec #67). On the phone `coverStyle` (`src/ui/Photo.tsx`, over core's `coverFrame`) sizes and offsets the `Image` inside its clipping frame (`PlantPhoto`, the hero). On the Web view `objectPosition` (`web/src/icons.tsx`) gives the `<img>` its `object-position`.
- A read that shows a photo returns `focus` beside `photo`, through `focusColumns` and `toFocus`.

### Picking and framing

- Picking a photo is `usePhotoPicker` (`src/ui/Photo.tsx`). Its `choose` picks, prepares and finds the point with the native module (`docs/agents/expo-native.md`), the centre where Vision finds none.
- Its `framing`, which the screen renders, is Frame photo: a full-screen `Modal` where the point is dragged or tapped, with the Garden square and the hero previewing it. A pageSheet's pan cancels the marker's drag a few moves in, hence full screen.
- Use Photo hands `Picked` on; Cancel deletes the prepared file. It's the only place a point is set by hand: no Reposition later (spec #67).
- New plant and Edit plant show the photo in `PhotoRow` (the square, and Add photo or Replace photo, the one VoiceOver hears) and keep a pick in `useStagedPhoto` until Add or Save files it with `setPlantPhoto`. A newer pick, or leaving the form, deletes its prepared file (#103).
- `useFindMissingFocus`, from the root layout, runs `findMissingFocus` once at launch: a point for each live photo without one (`photosWithoutFocus`, `setPhotoFocus`), one at a time, a failure left for the next launch.
- Drive Frame photo on the simulator with an XCUITest `press(forDuration:thenDragTo:)` on the element labelled "Photo, framed where the plant was found".

## Touch targets

- Every `Pressable` shows a `pressedStyle` and is a 44 pt target, with `hitSlop` where it's drawn smaller. Today's check circles fill with their tick instead, and the Garden grid's cells sink on a spring through `PressSink`.
- `hitSlop` reaches only as far as the nearest ancestor that clips (`overflow: 'hidden'`, a ScrollView), so that ancestor needs the padding.
- A header button needs the 44 pt as its own size (`target`), since UIKit routes touches to header items. So does the view inside a SwiftUI `Menu` (Today's ⋯), since SwiftUI takes its touches.

## Empty states

A screen or list with nothing to show shows `EmptyState` (`src/ui/EmptyState.tsx`): an icon, a title, one line where the title needs one and, where one applies, the action that fills it.

## Motion (#55, variant C on `prototype/motion`)

- Motion lives in `src/ui/motion.tsx`: springs where something arrives or settles (Today's check, the rest of a list moving into place, the hero photo settling from a slight zoom, a sheet's parts rising one after another, the undo toast), short fades where something leaves. Sheets and pushes stay native.
- Under Reduce Motion (`useReducedMotion`) everything only cross-fades, its fades marked `ReduceMotion.Never` since they move nothing, and the haptics stay.
- One care ticked is a light impact (`tickHaptic`). Success (`taskHaptic`) is for a task done: Log all and the log sheet's Save.
- Screens animate changes with Reanimated's layout animations and `withSpring`/`withTiming` only. React Native's `LayoutAnimation` aborted the app once (SIGABRT in `LayoutAnimationDelegateProxy`, a sheet closing during Today's refresh).
- An `Animated.ScrollView` that drives scroll motion (`useScrollOffset`) takes no `scrollEventThrottle`. Reanimated's default is 1, and the Plant screen's old 32 held its hero to 30 updates a second under 120 Hz scrolling. What JavaScript needs from the scroll comes through `useAnimatedReaction` and `scheduleOnRN`, only when it changes (the bar's title).
- Reanimated's `IOS_SYNCHRONOUSLY_UPDATE_UI_PROPS` static flag is on (`reanimated.staticFeatureFlags` in package.json, read at `pod install`, so changing it takes a native build). Transforms and opacity, such as the hero's drift, stretch and bar fade, go straight to the view each frame instead of through a shadow-tree commit, which made them judder on the owner's 120 Hz iPhone (2026-09-28).
- Fabric's hit-testing doesn't see those transforms, so a control that moves by an animated transform is tapped where its layout puts it.

## Dynamic Type

- React Native (0.88, Fabric) never measures text again when the text size changes under a running app, so views keep the old size's heights (Today's cards stood tall with small text). The root Stack in `app/_layout.tsx` is keyed by `useWindowDimensions().fontScale`, so every screen is drawn anew; expo-router keeps the navigation state, so the open screen stays open.
- Check it by launching at an accessibility size and switching to the default with `simctl ui content_size` while the app runs.
- React Native scales every text size by body text's multiplier (3.57 at the largest size), past iOS's own Title 2 (22 to 56 pt). A sheet's title and an `EmptyState` title take `maxFontSizeMultiplier={TITLE2_MAX_SCALE}` (theme.ts).
- Rows that break words at accessibility sizes stack (`accessibilitySize`), as the date picker's row and the Care Event sheet's title do.
- A header's text button is `TextButton header`: 44 pt, and capped with `maxFontSizeMultiplier={1}`, since UIKit's header title never grows.

## Accessibility (ticket #30)

- Every section heading, sheet title, `EmptyState` title and the Plant screen's name is a `Text` with `accessibilityRole="header"`.
- An icon beside its own words (`CareSymbol`, the archive box) is hidden from VoiceOver, which `Icon` does itself. An icon-only control labels its `Pressable`.
- SwiftUI views are labelled through their modifiers, never a React Native child. Today's ⋯ is `Menu` from `@expo/ui/swift-ui` with `accessibilityLabel`, since the community `MenuView` drop-in left SwiftUI's button unlabelled.
- Segmented choices are `Segmented` (`src/ui/Form.tsx`), a SwiftUI segmented `Picker` at `controlSize('extraLarge')`, 47 pt. Its labels, like UIKit's, don't grow with Dynamic Type.
- The compact `DatePicker` is 33 pt tall, which neither `controlSize` nor `frame` changes, and reads as "Date Picker" after the label above it.
- While a screen reader runs, the undo toast (`useUndoToast`) stays until Undo, the next toast or its screen losing focus, since VoiceOver can't reach the end of a screen within its 4 s (ticket #33).

### Checking it

- The simulator has no VoiceOver. Relaunch the app after editing the hook, then fake one with `RCTDeviceEventEmitter.emit('screenReaderChanged', true)` from the inspector.
- Check what VoiceOver gets with an XCUITest runner over the running app (`XCUIApplication(bundleIdentifier:)`, its snapshot tree and `performAccessibilityAudit`). A throwing test method run with `-only-testing` runs an empty stub, so run the whole bundle.
