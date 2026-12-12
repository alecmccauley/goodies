# Mobile app standard (Expo)

These rules apply to a new Expo app. Procedures are in [release.md](release.md) and [new-expo-app.md](new-expo-app.md). The keyboard rules (25 to 33) have a ready-made agent prompt in the goodies repository: [docked keyboard composer](https://github.com/alecmccauley/goodies/blob/main/prompts/docked-keyboard-composer.md).

Example file names below (`*.test.ts`, `app.identity.json` and so on) are suggestions. Pick names that suit your repository, then keep them stable.

## Baseline and dependencies

1. **Start on a pinned stack.** Expo SDK 58, React Native 0.88, React 19.3, Expo Router, gluestack-ui v5, NativeWind 5 and Tailwind 4 is the tested combination. Record the exact tested versions in a decision note in your repo and in the app's `package.json`.
2. **Pin every dependency exactly.** No `^` or `~` anywhere in the app's `package.json`. A range can move the runtime fingerprint on a fresh install. Enforce it with a test that fails on any range.
3. **NativeWind is a release candidate.** Pin `nativewind` `5.0.0-rc.1` together with `react-native-css` `3.1.0-rc.1`; NativeWind requires that exact version. Move both to stable together once NativeWind 5 stable ships.
4. **Know the gluestack caveats:**
   - The generated components are your code. Fix their type errors and bugs like any other source file.
   - Do not trust the CLI's output as is. It writes a broken setup for the current template, the wrong `react-native-css` and a `global.css` that fails on native. Apply the fixes in [new-expo-app.md](new-expo-app.md#1-scaffold).
   - `global.css` must not hold class-qualified `:root.light` or `:root.dark` selectors. Native rejects them. They go in a web-only CSS file.
   - On the web, Tailwind's `dark:` variant follows the OS, not the forced mode. Use tokens, which already swap, rather than `dark:` classes.
   - Override `lightningcss` in `pnpm-workspace.yaml`, not in `package.json`.
5. **Add a native module only on purpose.** Each one moves the fingerprint and needs a new store build before any OTA update reaches people. Group native additions into one planned build.
6. **Never upgrade the Expo SDK or React Native incidentally.** An upgrade gets its own issue, branch and store build.

## UI and tokens

7. **Use only role-based tokens.** Colours are CSS variables named by role (`background`, `foreground`, `primary`, `muted`, `border` and the like). Each holds a space-separated RGB triple in `global.css` and is exposed to Tailwind through `@theme inline`. Components use `bg-primary` and `text-foreground`, never a hex value.
8. **Keep one token table.** A single table per app generates both `global.css` (all platforms) and the web-only forced-mode CSS. A test fails when the generated files drift. The recipe is in [new-expo-app.md](new-expo-app.md#3-tokens-the-token-table-recipe).
9. **No opacity-modified colours on native.** Native draws nothing for `bg-foreground/90` and similar. Outside `.web.*` files, draw a solid colour and set `opacity`, as its own layer when it holds content.
10. **Light, dark and system come from the provider.** Pass the mode to the theme provider. On native, map `system` to `Appearance.setColorScheme('auto')`, not to `'system'`.
11. **Brand overrides are data.** A brand overrides named roles at runtime: `vars()` on a wrapping `View` on native, and one generated `<style>` of variable overrides on the web. Switching brands clears the previous overrides. Each brand's values come from that brand's own design system.
12. **Guard it with architecture tests.** Every app carries tests such as `no-hex.test.ts`, `no-translucent-colours.test.ts`, `no-web-globals.test.ts` and `routes.test.ts`. They run in `pnpm check`.
13. **Put platform differences in platform files.** `.web.tsx`, `.ios.tsx` and `.native.tsx` twins. Browser globals appear only in `.web.*` files.
14. **Restyle Android's Material chrome from JS.** Tab bar, headers and badges take the brand through screen and tab options, so the fingerprint does not move.
15. **Respect safe areas and side insets.** Content stays clear of notches, the home indicator, the side rails of foldable devices and the iPad sidebar, on either side.
16. **Finish every state.** Loading, empty, error and success, for every screen, before handoff.
17. **Make it accessible.** Every icon button has an accurate label. Sheet and modal titles have `accessibilityRole="header"`. Disabled and busy actions expose their state.
18. **Handle the largest text size.** Every screen and sheet scrolls when the person's text size makes its content taller than the window. The size cap is rule 31.

## Navigation and surfaces

19. **Pick the surface from the taxonomy.** Use the app's equivalent primitive for each:

    | Surface | Use for | Example primitive |
    | --- | --- | --- |
    | Tab root | Top-level destinations | Expo Router native tabs |
    | Full-screen stack route | A new page, multi-step flows, media viewers | A stack route inside a native screen wrapper |
    | Route-presented form sheet | Detail or edit flows that keep the parent in view | A form-sheet route with a fitted-height wrapper |
    | App-owned bottom sheet | Quick actions, short pickers, confirm or cancel | The app's sheet component |
    | Centered modal | A short blocking confirmation | The app's confirm dialog |
    | Select sheet | One choice from a list | The app's select sheet |
    | Text-entry editor | Long or multi-line text | A full-screen editor route |
    | Fallback screen | Blocked, missing or unresolved states | A screen with a state component |

    On Android the top app bar's actions use `Stack.Toolbar`.
20. **Navigation must match motion.** `chevron-left` is a horizontal return. `chevron-down` dismisses a vertical surface. `x` closes a temporary overlay with no "back" meaning. Icon, animation and destination agree.
21. **One primary action per surface.** Never put the same primary action in the header and the footer.
22. **Guard dirty state on every exit path.** Header dismissal, swipe-down, Android hardware back, scrim tap and route changes all go through one guard. It does not fire until something changed. Default copy: "Discard changes?" with "Keep editing" and "Discard changes". For new content: "Discard draft?" with "Keep editing" and "Discard draft". `usePreventRemove` also catches Android back.
23. **Every non-tab surface has a stable parent.** A deep link, a notification or a cold start can remove history. Back and dismiss must still land on the route's owner, never on a generic `/`.
24. **Minimum touch targets.** Icon buttons 44x44. Inputs, selects and full-row controls about 52. Whole navigation rows are tappable, not just their chevron.

## Keyboard and text entry

25. **One text-entry pattern.** A docked Composer on `react-native-keyboard-controller`:
    - Anything sent into a conversation (a message, comment or reply) uses the docked Composer: one per screen, above the keyboard, outside the scroll view.
    - Forms sit on the same keyboard layer. Fields stay inline and the action is docked above the keyboard.
    - Long or multi-line form text opens a full-screen editor route.

    The [docked keyboard composer prompt](https://github.com/alecmccauley/goodies/blob/main/prompts/docked-keyboard-composer.md) describes the pattern in full and walks an agent through building it.
26. **The keyboard layer.** A `KeyboardFill` at a box's foot is as tall as the keyboard's overlap of that box and follows a drag. Lists use `keyboardShouldPersistTaps="handled"` and `keyboardDismissMode="interactive"` on iOS. Android ignores `interactive`, so use `"on-drag"` there (or a gesture you implement with the keyboard library). Do not rely on `automaticallyAdjustKeyboardInsets`, which only iOS reads.
27. **Return adds a line and the button sends** in the Composer.
28. **Focus.** Reply focuses the Composer. Opening a screen does not. Opening the full-screen editor does.
29. **Direct-input exceptions.** Sign-in email and password, OTP code cells and URL fields may be plain inline `TextInput`s with keyboard avoidance owned by the route. Android users need the native cursor and paste menu for long pasted URLs. Nothing else is an exception.
30. **Keep an inventory of text fields.** Each app's docs keep a table of every file that draws a `TextInput`, its surface and its mode. A test fails when a file is missing from the table. Add the row in the same change as the field.
31. **Cap text at 2x on native.** On iOS and Android, every `Text` and `TextInput` that sets no `maxFontSizeMultiplier` is capped at 2. Reading text, such as messages and notes, opts out with `maxFontSizeMultiplier={0}`. The web applies no cap: the browser's zoom and text size are its own.
32. **Theme the caret and selection.** Every native `TextInput` takes the brand's caret and selection colours.
33. **Fix the open items before GA.** See [Known gaps to close before GA](#known-gaps-to-close-before-ga).

## Auth, data and state

34. **The API is the OIDC relying party.** The app runs the authorization request with PKCE in the system browser. The API redeems the code, holds the identity provider's tokens and returns its own session token. The app keeps only that token, in `expo-secure-store`. Identity provider tokens never reach the device.
35. **A Node and TypeScript API, with shared Zod wire schemas** in a contract package that the app and the API both import.
36. **State is `useSyncExternalStore` stores plus per-feature hooks.** No react-query or zustand by default.

## Day-one defaults

Every new app ships all four.

37. **Push.** `expo-notifications` through Expo's push service, FCM v1 on Android, and a named Android channel created before the permission request. Ask for permission only once the person has the relevant content on screen. Send the token again only when it changed. A denied permission registers nothing. Test iOS payloads locally with `xcrun simctl push`. A Reply action on an Android notification needs `expo-task-manager`, a native module and a new build, so plan it as native work.
38. **Deep links.** The API serves `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json` on the app host. `app.identity.json` carries `ios.associatedDomains` and the Android host, and the config adds intent filters with `autoVerify`. A `native-intent.ts` (`redirectSystemPath`) maps every incoming link to a route, with a stable parent when the link removes history.
39. **Drafts on disk.** Every surface for draftable content (messages, comments, notes and other composed text) keeps its draft on disk under a key (`useDraft(key)`), survives a relaunch, and is cleared on sign-out and account deletion. Credentials, passwords and one-time codes are never persisted: sign-in fields and OTP cells never use the draft store. A JSON file in the app's document directory, written as the person types, is enough.
40. **Offline cached reads.** Reads show the last cached data with a clear offline state. Every request has a bounded timeout (20 seconds is a sensible default) and fails like a lost connection. Input is kept when a send fails. Connection state comes from one provider that uses NetInfo on native and the browser's online events on the web. Build it on rule 36's stores, not on react-query.

## Native config, OTA and the fingerprint

41. **Runtime version by fingerprint.** `runtimeVersion: { policy: "fingerprint" }`, and `updates.fallbackToCacheTimeout: 0` so startup never waits for the network. A new update applies on the launch after it downloads.
42. **Know what OTA can change.**

    | OTA can change | Needs a new store build |
    | --- | --- |
    | JS and TypeScript: screens, copy, logic, styles | Adding, removing or upgrading a native module |
    | Images, fonts and other bundled assets | Permissions, `Info.plist` entries, Android manifest entries |
    | `EXPO_PUBLIC_*` values (inlined into the bundle) | Native Expo config: icon, splash, schemes, identifiers, privacy manifest, `updates`, plugins |
    | | An Expo SDK or React Native upgrade |

43. **Know what moves the fingerprint.** Native modules and their versions in the lockfile, native Expo config fields and the files they point to, config-plugin files (even a comment edit), the app's `package.json` scripts and `.gitignore`. Do not add package scripts in work meant to ship OTA.
44. **Record the expected fingerprint.** A versioned file (for example `.github/tools/expo-expected.json`) holds each platform's intended runtime for the current source tree. It can move ahead of the shipped binaries; update it in the same PR as the native change. The OTA workflow checks it before publishing and stops when it differs.
45. **Permission strings and entitlements need the account owner's approval** before they go into the config.
46. **Keep the privacy manifest in sync.** A test reads every module's manifest and fails when a dependency adds a required-reason API that has not been reviewed. Keep manifest aggregation on. See [release.md](release.md#privacy-manifest).

## Testing

47. **Per PR:** Vitest, the architecture tests from rule 12, and Playwright web harnesses (`verify/*.mts`). Run `pnpm check` before you open the PR.
48. **Before a release:** an on-demand iOS Simulator and Android Emulator pass on a dedicated Mac, with one shared set of Maestro flows. The steps are in [new-expo-app.md](new-expo-app.md#8-simulator-and-emulator-testing).
49. **Simulator passes are never a CI gate.** Local Macs are never GitHub Actions runners. Agents start a pass on demand with the repo's scripted, versioned commands, not by working out simulator setup each time. A hosted cloud simulator is the fallback when no Mac is available. It is billed by the minute, so use it only then.
50. **Maestro flows** take `appId` as a variable, mark OS-specific prompts `optional`, and need `JAVA_HOME` set.
51. **Real devices before launch.** Each build's acceptance runs on real iPhones, iPads and Android devices, with a per-build checklist of what to check on each device.

## Release and store discipline

Every build, store upload, OTA publish and rollback needs explicit authorization for its target: see the authorization table in [release.md](release.md#who-may-start-what). In short, production publishes and rollbacks need the account owner's explicit OK. The only exception: an update that is breaking the app may be rolled back first and reported to the account owner at once ([release.md](release.md#who-may-start-what)). Release builds (EAS store and preview builds) and OTA updates run only through GitHub Actions workflows, started by hand on `main`, with `EXPO_TOKEN` held in a GitHub environment that only `main` can use. The token is never saved on a dev box. Play uploads are keyless through Workload Identity Federation. Publish to `preview` first. Roll back on the same channel the bad update went to. The one build outside a workflow is the local debug build for an emulator pass ([new-expo-app.md](new-expo-app.md#8-simulator-and-emulator-testing)); it is never uploaded anywhere. Procedure: [release.md](release.md).

## Known gaps to close before GA

These are hard in React Native today. Every app must solve them before general availability. They are not permanent limitations.

| # | Requirement | Why it is hard |
| --- | --- | --- |
| 1 | A hardware keyboard's Enter sends, and Esc clears a chip, in every Composer | React Native's `TextInput` cannot tell a hardware Enter from the software Return without native code. It needs a native key-command handler, so a native change and a new build |
| 2 | Android keeps the caret in sight in a long note once the note is taller than the room above the keyboard | A full-screen editor can be built and unit-tested, but the caret on Android has to be checked on a device |
| 3 | Drafts on disk for every draftable text surface (rule 39) | It is easy to cover chat and forget comments, notes and replies, which then lose their text on relaunch |
