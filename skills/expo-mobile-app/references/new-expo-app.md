# New Expo app: starter checklist

Work through this list from top to bottom when you start a new Expo app. The rules behind each step are in the [mobile app standard](standard.md). Releases are in [release.md](release.md).

File names below are suggestions. Every example value is synthetic.

## 1. Scaffold

- [ ] Create the app with `create-expo-app` pinned, and pin the template to the SDK too (`create-expo-app@5.0.0 --template default@sdk-58`).
- [ ] Install `expo-dev-client` pinned. The simulator and emulator passes in step 8 load the app through a development client.
- [ ] Add gluestack with its CLI pinned to the tested version: `npx gluestack-ui@5.0.3 init --nativewind-v5`, and `npx gluestack-ui@5.0.3 add … --nativewind-v5` for components. In a pnpm workspace, check that it did not fall back to NativeWind v4.
- [ ] Pin every dependency exactly (no `^` or `~`), at the versions you tested. Enforce it with a test that fails on any `^` or `~` in `dependencies` and `devDependencies`. Keep that test to the pin assertion; do not tie it to specific modules.
- [ ] Apply the fixes the CLI needs:

  | What the CLI does | Fix |
  | --- | --- |
  | Aliases `@` to `./` with `babel-plugin-module-resolver`, but the template keeps code in `src/` | Remove the plugin. Metro reads tsconfig `paths` |
  | Adds NativeWind v4's `nativewind/babel` preset and `nativewind/types` | Babel is just `babel-preset-expo`. NativeWind writes its own `nativewind-env.d.ts` |
  | Installs `nativewind ^5.0.0-rc.1` with `react-native-css ^3.0.7`, and hides the mismatch with `legacy-peer-deps=true` | Install `nativewind@5.0.0-rc.1` and `react-native-css@3.1.0-rc.1` exactly. Drop `legacy-peer-deps` |
  | Puts `:root.dark` and `:root.light` in `global.css`, which native rejects | Move them to a web-only CSS file loaded through a `.web.ts` import (step 3) |
  | Web provider leaves a forced class on `<html>` when switching back to `system` | Fix the provider's `system` effect so it removes the class |
  | Generated components fail `tsc --noEmit` | Fix them. They are your code now |
  | `@/global.css` side-effect import fails typecheck | `declare module '*.css';` in `src/css.d.ts` |

- [ ] Override `lightningcss` to the tested `1.30.1` in `pnpm-workspace.yaml` (`overrides: lightningcss: 1.30.1`). pnpm ignores `"pnpm": { "overrides" }` in `package.json` there.
- [ ] Use `web.output: "static"` if the app ships to the web.

## 2. `app.identity.json`

One file holds every per-app value. `app.config.ts` reads it with `readFileSync` and validates it with a `parseIdentity` function that throws and names the bad field. Do not `import` the JSON: an import would become another fingerprint source.

- [ ] Commit an `app.identity.example.json` with synthetic values. Keep the real file wherever the repo keeps per-deployment config.
- [ ] Include these fields:

  | Field | What |
  | --- | --- |
  | `name`, `slug`, `owner` | App name, Expo slug, Expo account |
  | `schemes` | URL schemes. The first is the app's own scheme |
  | `nativeRedirectScheme` | The scheme of the OIDC native redirect |
  | `ios.bundleIdentifier` | iOS bundle id |
  | `ios.associatedDomains` | `applinks:<app-host>`. Validation checks it matches `android.appLinkHost` |
  | `android.package` | Android package |
  | `android.appLinkHost` | The host the Android intent filters verify (`autoVerify`) |
  | `eas.projectId` | EAS project id |
  | `updatesUrl` | EAS Update URL |
  | `origin` | The API origin the app talks to |
  | `links` | Support, privacy and terms URLs |

  ```json
  {
    "name": "Example",
    "slug": "example",
    "owner": "example",
    "schemes": ["example", "org.example.app"],
    "nativeRedirectScheme": "org.example.app",
    "ios": { "bundleIdentifier": "org.example.app", "associatedDomains": ["applinks:app.example.test"] },
    "android": { "package": "org.example.app", "appLinkHost": "app.example.test" },
    "eas": { "projectId": "00000000-0000-4000-8000-000000000000" },
    "updatesUrl": "https://u.example.test/updates",
    "origin": "https://app.example.test",
    "links": { "support": "https://example.test/support/", "privacy": "https://example.test/privacy/", "terms": "https://example.test/terms/" }
  }
  ```

- [ ] In `app.config.ts`, set `runtimeVersion: { policy: "fingerprint" }` and `updates.fallbackToCacheTimeout: 0`.

## 3. Tokens: the token-table recipe

Works for any brand.

- [ ] **Write one token table** in TypeScript: each role with a light and a dark hex value. Hex lives only here. Example values for illustration, not a real palette:

  | Role | Light | Dark |
  | --- | --- | --- |
  | `background` | `#F5F5F0` | `#1A1C1E` |
  | `foreground` | `#22262A` | `#EEEEE8` |
  | `primary` | `#2F5F7A` | `#8DB4CC` |
  | `primary-foreground` | `#FFFFFF` | `#1A1C1E` |
  | `muted` | `#E9E7E0` | `#26292C` |
  | `border` | `#D9D6CE` | `#363A3E` |
  | `success`, `warning`, `destructive` and their `-foreground` | as the brand gives them | as the brand gives them |

  The values come from the brand's own design system.
- [ ] **Generate `global.css`** (all platforms) from the table:
  - `:root { --background: 245 245 240; … }` for light, and the dark values inside `@media (prefers-color-scheme: dark) { :root { … } }`, both inside `@layer theme`. Values are space-separated RGB triples.
  - `@theme inline { --color-background: rgb(var(--background)); … }` so Tailwind has `bg-background`, `text-foreground` and the rest.
- [ ] **Generate the web-only forced-mode file** (for example `theme-mode.web.css`) from the same table: `:root.light { … }` and `:root.dark { … }`. Load it from a `.web.ts` module, with a no-op native twin.
- [ ] **Add a script** (`theme:css`) that writes both files, and a test that fails when either differs from what the table generates.
- [ ] **Wire the mode** through the theme provider: `'light' | 'dark' | 'system'`. On native, `Appearance.setColorScheme(mode === 'system' ? 'auto' : mode)`.
- [ ] **Brand overrides as data**: a brand is a map of role to light and dark values. On native, apply it with `vars()` on a wrapping `View`. On the web, write one generated `<style>` of overrides. Switching brands clears the old overrides.

## 4. Architecture tests to write first

Point each scan at the app's own folders. They run in `pnpm check`.

- [ ] `src/no-hex.test.ts`: no hex colour anywhere in app source.
- [ ] `src/no-translucent-colours.test.ts`: no opacity-modified colour utility outside `.web.*` files.
- [ ] `src/no-web-globals.test.ts`: no `document`, `window`, `navigator`, `localStorage`, `sessionStorage` or `location` outside `.web.*` files.
- [ ] `src/routes.test.ts`: every route file matches the app's documented route list.
- [ ] `scripts/privacy-manifest.test.ts` with `privacy-manifest.ts` and `print-privacy-manifest.ts`: the privacy manifest matches the reviewed list, and aggregation stays on ([release.md](release.md#privacy-manifest)).
- [ ] A pin test: every dependency pinned exactly (step 1).

## 5. Keyboard and Composer starter set

Build these under `src/` and style them with the app's tokens. Install `react-native-keyboard-controller` pinned, and mount its `KeyboardProvider` at the root. The [docked keyboard composer prompt](https://github.com/alecmccauley/goodies/blob/main/prompts/docked-keyboard-composer.md) covers the behaviour in detail.

| File | What it does |
| --- | --- |
| `keyboard/dock.tsx` | `useKeyboardFill`, `KeyboardFill` and `KeyboardDock`: a filler at a box's foot as tall as the keyboard's overlap of that box, driven on the UI thread so it follows a drag |
| `keyboard/dock.web.tsx` | The web twin: no keyboard layer |
| `keyboard/fill-height.ts` | The overlap maths (`fillHeight`): never less than the room kept with the keyboard down |
| `keyboard/form-scroll.tsx` | Fields in a scroll view with a footer docked above the keyboard |
| `keyboard/reveal.ts` | `useRevealFocused`: keeps the focused field in sight |
| `keyboard/keyboard-guard.test.ts` | Fails when a file that draws `TextInput` is missing from the app's text-field inventory, or when a scroll view relies on `automaticallyAdjustKeyboardInsets` |
| `composer/composer.tsx` | The docked Composer: the field, Send, one chip, slots for attachments, an error line. It keeps no draft: `value` and `onChange` belong to the caller |
| `composer/grow.ts` | How tall the field grows: one line empty, about six lines, at most 40% of the window |
| `theme/text-cap.ts` | The 2x `maxFontSizeMultiplier` cap |
| `theme/apply-text-cap.ts` | Applies the cap to every `Text` and `TextInput` that sets none, by wrapping the JSX factories once on native (`apply-text-cap.web.ts` is the web twin) |
| `theme/field-colours.ts` | Draws every `TextInput` with the brand's caret and selection colours |
| `text-entry/editor.tsx`, `text-entry/state.ts` | The full-screen editor for long text, with its route `app/(app)/edit-text.tsx`. Keeps the draft until Save and guards a dirty exit |

- [ ] Start the app's text-field inventory table (surface, file, field, mode) in its docs, and point `keyboard-guard.test.ts` at it.
- [ ] Mark direct-input exceptions (sign-in email and password, OTP cells, URL fields) in the inventory.

## 6. Day-one defaults

- [ ] **Push.** `expo-notifications` pinned, `enableRemoteNotifications: true` in its plugin config (with the account owner's approval of the entitlement). FCM v1 key on EAS, and `google-services.json` placed at build time. Create a named Android channel before asking. Ask only once the relevant content is on screen. Send the token only when it changed. Test iOS payloads with `xcrun simctl push <device> <bundle-id> payload.json`.
- [ ] **Deep links.** The API serves the apple-app-site-association file and `assetlinks.json` on the app host. `app.identity.json` carries `associatedDomains` and the Android host. Add `app/+native-intent.tsx` with `redirectSystemPath` from `native-intent.ts`, and give every linked route a stable parent. Verify:
  - `curl https://<app-host>/.well-known/apple-app-site-association` and `…/assetlinks.json` return JSON with the right content type and no redirect.
  - iOS Simulator: `xcrun simctl openurl booted https://<app-host>/<path>`.
  - Android: `adb shell am start -a android.intent.action.VIEW -d https://<app-host>/<path>`, and `adb shell pm get-app-links <package>` to see verification state.
- [ ] **Drafts.** Build `useDraft(key)` for draftable content only: messages, comments, notes and other composed text. One JSON file in the app's document directory, written as the person types, read on open, cleared on send, sign-out and account deletion. Credentials, passwords and one-time codes are never persisted: sign-in fields and OTP cells never use the draft store.
- [ ] **Offline reads.** An offline provider (NetInfo on native, browser online events on the web), a bounded `fetch` wrapper (20 seconds), cached last reads in the stores, a visible offline state, and input kept on a failed send.

## 7. `.maestro/` starter layout

```text
.maestro/
  smoke.yaml
  flows/
    open-dev-client.yaml
```

- [ ] `smoke.yaml` starts with `appId: ${APP_ID}`, launches with `clearState: true`, runs `flows/open-dev-client.yaml`, waits for the first screen, takes a screenshot and checks one control. It needs `APP_ID` and `DEV_CLIENT_URL` and never sends real data.
- [ ] `flows/open-dev-client.yaml` opens `${DEV_CLIENT_URL}` (the dev client's `exp+<slug>://expo-development-client/?url=<metro-url>` link) and dismisses OS and dev-menu prompts in `runFlow` blocks with `when: visible` (and `when: platform: iOS` where only one OS shows it). A step that may not appear is `optional: true`.
- [ ] Shared flows go in `flows/`. Platform-specific steps stay in `when: platform` blocks, so Android reuses the same files.
- [ ] Do not use `clearKeychain`: it wipes the whole simulator keychain.

## 8. Simulator and emulator testing

An on-demand check on a dedicated Mac, started by a person or an agent. It is never a CI gate, never makes the Mac a CI runner and never starts EAS builds. Put the commands in the repo as scripts so nobody works out the setup again.

**Topology**

| Half | Runs on | What |
| --- | --- | --- |
| Server | A development host | Metro (default port `8081`) and the app's API and backing services, all bound to `127.0.0.1` only |
| Simulator or emulator | A dedicated Mac | Boots the iOS Simulator or the Android Emulator headless, installs the cached development build, runs the Maestro flow and saves screenshots |

- **Reaching the server.** The Mac reaches the development host through an SSH tunnel that can do nothing else. Give the tunnel its own key, and in the host's `authorized_keys` restrict it: `restrict,port-forwarding,command="/usr/sbin/nologin",permitopen="127.0.0.1:<port>"` for each approved port. The script opens only the forwards it needs, bound to `127.0.0.1` on the Mac. Also set `AllowTcpForwarding local` for the tunnel account: `port-forwarding` re-enables forwarding, and `permitopen` only limits where local forwards may go. Keep the approved port list in one place, and ask its owner to add a port instead of editing the key's options yourself.
- **What the simulator loads.** The installed development client opens Metro on `127.0.0.1` through the tunnel and pulls the unbuilt JS from it. The app is pointed at loopback URLs for the API.
- **Workspace.** One folder per app on the Mac, outside any CI workspace, with the cached development build inside. For iOS, the script picks the newest finished build of the `development-simulator` profile with `eas build:list` and downloads it with `eas build:download`, only when the cache is missing or `--refresh-build` is passed. Refresh it after any native change.
- **Tools.** Node and pnpm from a version manager such as fnm (use a login shell or load it first). Maestro needs `JAVA_HOME` set to a JDK it supports.

Steps:

- [ ] **Server prerequisites.** A dedicated worktree where the app's setup has written its local env files, local backing services running on loopback, and nothing else listening on the ports you need.
- [ ] On the development host: `pnpm sim:server`. It starts Metro and the API on loopback, refuses when the ports are taken or the env points anywhere but loopback, and stops what it started on exit.
- [ ] On the Mac, in a checkout of the same branch: `pnpm sim:ios -- --tunnel <tunnel-alias>`. Useful options: `--device <name|udid>`, `--flow <path>`, `--out <dir>`, `--refresh-build`, `--keep-booted`.
- [ ] Read the screenshots and Maestro output in the `--out` folder.
- [ ] **Teardown.** Both scripts trap exit and interrupt. `sim:ios` closes only its own tunnel (through its control socket) and shuts down the simulator only if it booted it. Stop `sim:server` with Ctrl+C. Check that nothing is left: no tunnel process on the Mac, no booted simulator you started, and nothing listening on the ports you used.

### Android Emulator

The emulator runs on the same Mac, on demand, with the same `.maestro/` flows.

- **SDK.** `ANDROID_HOME=~/Library/Android/sdk`. Put `platform-tools` and `emulator` on `PATH`.
- **Emulator.** A headless ARM64 virtual device (for example a Pixel 8 on Android 15, API 35). A warm snapshot boot takes seconds. Start it with `emulator -avd <avd-name> -no-window -no-audio -no-boot-anim` and target it by its adb id (`emulator-5554`): `adb -s emulator-5554 …` and `maestro --device emulator-5554 …`.
- **Ports.** Open the tunnel forwards as for iOS, then map the same ports into the emulator with `adb -s emulator-5554 reverse tcp:<port> tcp:<port>` for Metro (`8081`) and the API and backing services you use. The emulator then reaches the host's loopback services at `127.0.0.1:<port>`.
- **Development APK.** Compile it locally with `expo prebuild` and Gradle `assembleDebug` for `arm64-v8a`, with no EAS build credits. This local debug build is only for the emulator pass; release and store builds still go through the workflows in [release.md](release.md). Gradle needs a JDK 17 (for example Homebrew `openjdk@17`, set as `JAVA_HOME` for the build). A cold build takes several minutes. Cache the APK per app and install it with `adb -s emulator-5554 install -r <apk>`. Rebuild it after any native change.
- **Maestro.** Tested with Maestro 2.13.0 on a newer JDK than the one used for the build. Set `JAVA_HOME` separately for each tool.
- **Shared flow.** On Android the dev client needs this wait before `openLink`, otherwise `openLink` fires before the dev launcher UI mounts. Put it in an Android-only block, so the shared flow does not make iOS wait for text that only the Android dev launcher shows. Add it just before the `runFlow` that opens the dev client, or at the top of `flows/open-dev-client.yaml`:

  ```yaml
  - runFlow:
      when:
        platform: Android
      commands:
        - extendedWaitUntil:
            visible: "(?i)development servers"
            timeout: 30000
  ```

  An end-to-end Android smoke run takes under a minute.
- **Running the flow.** The smoke flow needs `APP_ID` and `DEV_CLIENT_URL`, as on iOS. `DEV_CLIENT_URL` points at Metro on `127.0.0.1:8081`, which the emulator reaches through `adb reverse`:

  ```sh
  maestro --device emulator-5554 test -e APP_ID="$APP_ID" -e DEV_CLIENT_URL="$DEV_CLIENT_URL" .maestro/smoke.yaml
  ```

  `APP_ID` is the app's Android package, for a development build usually with a distinct suffix.
- **Teardown.** As for iOS: stop the emulator you started (`adb -s emulator-5554 emu kill`), close only your own tunnel, and stop `sim:server` on the development host.

The fallback when no Mac is available is a hosted cloud simulator pass with a stub identity provider. It is billed by the minute.

## 9. First PR checklist

- [ ] Every screen has loading, empty, error and success states, and you have looked at each.
- [ ] Text entry follows the keyboard pattern, and every new field is in the inventory table.
- [ ] Accessibility: labels on icon buttons, header roles on sheet titles, and the largest text size checked.
- [ ] The fingerprint: run `npx expo-updates fingerprint:generate --platform ios` and `--platform android`. If either changed, update the expected file and say a new build is needed.
- [ ] `pnpm check` is green.
- [ ] The PR description says what you ran and what you saw: commands, test results, screenshots of the web harness or simulator pass, and anything you could not verify.
