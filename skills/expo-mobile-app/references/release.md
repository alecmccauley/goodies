# Mobile release: EAS builds, TestFlight, Play and OTA updates

How an Expo app built to the [mobile app standard](standard.md) is built, sent to testers, updated over the air and rolled back. Replace each placeholder, such as `<app-dir>` or `<ios-group-id>`, with the app's own value.

**Nothing in a release workflow runs on push or merge.** Every build, upload and update is started by hand from GitHub's Actions tab on `main`.

## Who may start what

Builds, store uploads, OTA publishes and rollbacks are deployment and store submission. Each needs separate, explicit authorization for that target. A comment on a ticket or an earlier approval for another target is not authorization. Two roles appear below: the **release owner** (the person responsible for releases of this app) and the **account owner** (the person who owns the store and Expo accounts).

| Action | Who authorizes it |
| --- | --- |
| A `preview` or `check` build, a TestFlight build, an upload to Play internal testing, a `preview` OTA update, a `preview` rollback | The release owner or the account owner |
| A `production` OTA update | The account owner's explicit OK, every time |
| A `production` rollback | The account owner's explicit OK. The one exception: a rollback may go ahead without prior OK when the update is breaking the app. Then report it to the account owner at once |
| Closed, open or production store tracks, App Store release | The account owner, by hand in the store consoles |

## `EXPO_TOKEN` for a single command

Workflows read `EXPO_TOKEN` from their GitHub environment. When a runbook step runs eas-cli from a terminal (a rollback, a credentials check), read the token from your secret manager into that one command's environment. Never export it, write it to a file or print it:

```sh
cd <app-dir>
EXPO_TOKEN="$(<secret-manager-read-command> '<expo-token-reference>')" \
  npx eas-cli@<eas-cli-version> <command>
```

## The pieces

| Piece | What it is |
| --- | --- |
| EAS project | One per app, `<expo-owner>/<slug>`. Its id is `eas.projectId` in `app.identity.json` |
| Version | `version` in `app.config.ts`. EAS sets the build number and version code (`cli.appVersionSource: remote` in `eas.json`, `autoIncrement` on `production`). Profiles that extend `production` inherit it, so `preview` builds also get new numbers; `check` turns it off |
| eas-cli | Pinned in every workflow and command, for example `npx eas-cli@<eas-cli-version>`. Use the version you have tested. `eas.json` `cli.version` sets the minimum |
| Node and pnpm on EAS | Pinned in `eas.json` `build.base` (`node`, `pnpm`), matching the repo |
| `EXPO_TOKEN` | An Expo robot token for the project, kept in your secret manager and in a GitHub environment that only `main` may use. Never saved on a dev box |
| Channels | `production` and `preview` for OTA updates, plus `simulator` |
| Runtime version | The fingerprint of the native layer, per platform. The intended runtime of the current source tree is recorded in an expected file (for example `.github/tools/expo-expected.json`) |

## EAS build profiles

| Profile | Extends | For | Notes |
| --- | --- | --- | --- |
| `base` | none | Shared settings | Pinned `node` and `pnpm`, and the iOS build image |
| `production` | `base` | Store builds: TestFlight and Play | `distribution: store`, channel `production`, `autoIncrement: true` |
| `preview` | `production` | Trying an OTA update before production | `distribution: internal`, channel `preview`. Android builds an APK to install directly, outside Play |
| `check` | `production` | Proving a branch compiles and signs | `autoIncrement: false`, so it takes no new build number. Never upload it |
| `development-simulator` | `base` | A development-client build for the iOS Simulator, cached by the simulator scripts | `developmentClient: true`, `ios.simulator: true`, channel `development` |
| `simulator` | `base` | An iOS Simulator build or Android APK against the production API, for a person who signs in themselves | `ios.simulator: true`, channel `simulator` |
| `simulator-local` | `simulator` | Agent simulator passes against a stub sign-in | The API origin defaults to `http://127.0.0.1:<port>`, set at build time. This profile alone also accepts an origin passed at launch, and only an `https://<name>.trycloudflare.com` quick-tunnel origin, for a remote hosted-simulator session. Every other profile is built without that switch |

**A preview-build workflow is required setup for a new app.** The standard allows builds only through workflows, and the OTA flow below needs a `preview` build on the current runtime. Add a manually dispatched workflow (or a profile input on the build workflows) that builds `--profile preview` for iOS and Android, on `main` only, in the same GitHub environment.

`eas.json` may also have `submit` profiles for the Play internal track, but EAS holds no Play key, so nothing on EAS uploads to Play. The upload is the keyless workflow below.

## iOS: build and upload to TestFlight

Needs authorization ([Who may start what](#who-may-start-what)).

1. In GitHub, open **Actions → iOS → Run workflow** on `main`. Leave **Upload the build to TestFlight** ticked.
2. The job runs on Ubuntu (about two minutes) and only asks EAS to build: `build --platform ios --profile production --non-interactive --no-wait`, plus `--auto-submit` for TestFlight. The step summary links the EAS build.
3. EAS builds and signs on its own Macs (about 20 minutes) and uploads to App Store Connect.
4. Apple processes the build in 5 to 30 minutes. Then internal testers see it in TestFlight.

A failed build or upload shows on the EAS build page. Run the workflow again; each run takes a new build number.

## Android: build and upload to internal testing

Needs authorization ([Who may start what](#who-may-start-what)).

1. **Actions → Android → Run workflow** on `main`. EAS builds and signs the AAB (about 15 minutes). The step summary shows the **EAS build id**.
2. Before uploading a build that adds a native module, diff its merged manifest permissions against the previous release and review what was added.
3. **Actions → Android upload → Run workflow** on `main`, with the build id and **release status** `completed`. The job:
   - checks with Expo that the build is a finished `production` store build of this package, from a commit on `main`, and downloads the AAB,
   - signs in to Google Cloud with no key: GitHub's OIDC token (`id-token: write`) is exchanged through Workload Identity Federation for a short-lived token of the Play release service account,
   - runs the Play Developer API's edit: insert, upload the bundle, set the `internal` track, commit. A failure before the commit deletes the edit, so Play is unchanged. If the commit's outcome is unclear (a lost response), read the track before running again.
4. Internal testers usually get the build from the Play Store within minutes. Internal testing is not a public review track, but Google may still review a first release or later changes, so allow for a delay.

`completed` replaces the internal track's one completed release. If the track holds a draft, a staged rollout or more than one release, the run fails and says so. `draft` adds the build beside the live release, for someone to roll out by hand in Play Console. Closed, open and production tracks are released by hand in Play Console. Nothing uploads to them.

Keep the upload as a script in the repo (for example `.github/tools/play-upload.sh`). Define the Google Cloud side (the workload identity provider and the Play release service account) in your infrastructure as code.

## OTA updates

Builds include `expo-updates`. Each launch checks for an update without waiting (`fallbackToCacheTimeout: 0`). A new update downloads in the background and applies on the next launch. An update reaches only builds on the same channel and the same runtime version. What OTA can and cannot change is in the [standard](standard.md#native-config-ota-and-the-fingerprint).

### Runtime versions and the fingerprint guard

The runtime version is a hash of the native layer, and iOS and Android have different hashes. See the current hash for a platform:

```sh
cd <app-dir>
npx expo-updates fingerprint:generate --platform ios
npx expo-updates fingerprint:generate --platform android
```

The expected file records the intended runtime of the current source tree, for each platform:

```json
{ "ios": "<ios-runtime-hash>", "android": "<android-runtime-hash>" }
```

Update it in the same PR as any change that moves a fingerprint. The file can then be ahead of every installed binary: it says what `main` needs, not what has shipped. Plan a new build for that platform. Until that build ships, an OTA update from `main` reaches nobody on that platform.

### Publish: preview first, then production

1. Merge the change to `main`.
2. Check that the `preview` build's fingerprint matches the expected file, for each platform you will publish. The EAS build page shows the build's fingerprint and channel. If they differ, make a new `preview` build first, through the preview-build workflow ([EAS build profiles](#eas-build-profiles)).
3. **Actions → OTA → Run workflow** on `main`:
   - **channel:** `preview`
   - **platform:** `all` (the default), `ios` or `android`. Pick one platform when only that platform's runtime is current, or when the change only concerns it
   - **message:** what changed, as testers should read it. It goes in the job summary. The update message sent to EAS is generated from the commit
   - **confirm:** leave empty

   A `preview` publish needs authorization ([Who may start what](#who-may-start-what)).
4. The workflow:
   - checks the fingerprint of each platform it publishes against the expected file, and stops if one differs or is missing,
   - exports the bundle itself (`expo export`) with the production origin and no `.env` files, so variables hosted on EAS cannot change what ships,
   - uploads it with the pinned eas-cli (`eas update --skip-bundler`, with `--environment` set to the project's EAS environment where it uses them),
   - checks that each platform got an update on the expected runtime, and fails the run if not.

   `all` makes two update groups, one per platform. The job summary lists each platform's runtime, update group id, update id and EAS link. Keep the group ids: rollback needs them.
5. Check each platform you will promote, on a device with that platform's `preview` build. Open the app and wait for the download to finish, then quit it fully and open it again. With `fallbackToCacheTimeout: 0`, reopening before the download finishes still shows the old bundle. Confirm the update id the app runs (`Updates.updateId`) matches that platform's update id in the job summary, then check the change.
6. **Get the account owner's explicit OK for production.** Nothing in the workflow can check this, and it covers this update only. Only once you have it, publish to `production` the code you tested: run the workflow again from the same commit with channel `production` and type `production` in **confirm**, or promote the verified group with `eas update:republish --group <group-id> --destination-channel production`. The workflow refuses a production run without that typed confirmation. If `main` has moved on since the preview, do not publish the newer commit without testing it on `preview` first.

### Roll back

Roll back on the same channel the bad update went to, as soon as it shows. A `preview` rollback needs authorization from the release owner or the account owner. A `production` rollback needs the account owner's explicit OK; the one exception is an update that is breaking the app, which may be rolled back first and reported at once ([Who may start what](#who-may-start-what)). Run each command from `<app-dir>` with the token injected for that command only ([`EXPO_TOKEN` for a single command](#expo_token-for-a-single-command)):

```sh
# Back to the previous update on that branch and runtime, or to the
# build's embedded bundle if there was none. The group must be the latest.
EXPO_TOKEN="$(<secret-manager-read-command> '<expo-token-reference>')" \
  npx eas-cli@<eas-cli-version> update:rollback <ios-group-id> --platform ios

# To any earlier update.
EXPO_TOKEN="$(<secret-manager-read-command> '<expo-token-reference>')" \
  npx eas-cli@<eas-cli-version> update:republish --group <earlier-ios-group-id> --platform ios
```

Each command acts on one platform. A run with `all` made an iOS group and an Android group, so roll back every platform the fault reaches, each with its own group id. To fix forward, revert on `main` and publish again.

## Privacy manifest

The app's `ios.privacyManifests` in the Expo config becomes its `PrivacyInfo.xcprivacy` at build time. App Store Connect refuses an upload that uses a required-reason API without a reason.

- **Required-reason APIs.** The app's config declares only the reasons that fit the app itself. A reviewed list (for example `scripts/privacy-manifest.ts` exporting `reviewedReasons`) records each reason the installed modules declare and whether the app declares it too.
- **Aggregation stays on.** Expo's Podfile merges every pod's manifest into the app's at `pod install`. Never set `ios.privacyManifestAggregationEnabled` (expo-build-properties) or `apple.privacyManifestAggregationEnabled` (`Podfile.properties.json`) to false.
- **Collected data** lists what the app really collects. Keep App Store Connect's App Privacy answers the same.

The test (`scripts/privacy-manifest.test.ts`) reads the modules' manifests from `node_modules`. It fails when a module declares a reason the reviewed list does not cover, when the config differs from the reviewed list or holds an SDK-only reason, or when aggregation is off. A lockfile change reruns it in `pnpm check`.

When it fails:

1. Print what the modules declare:

   ```sh
   cd <app-dir>
   pnpm exec tsx scripts/print-privacy-manifest.ts
   ```

2. Review each new reason against Apple's list and record it in the reviewed list.
3. Copy into the app's config only the reasons that apply to the app's own code. Reasons declared by dependencies stay in the reviewed list, and aggregation adds them at build time.

The change moves the iOS fingerprint and ships with the next build.

## One-time setup

Do these once per app, in this order.

1. **Store accounts.**
   - App Store Connect: create the app record under `<apple-team-id>`, and add internal testers to a TestFlight group (turn on automatic distribution for the group, or add each build to it by hand). Set up iOS signing and the App Store Connect API key for submission once with `eas credentials` and `eas submit`, so the non-interactive `--auto-submit` has what it needs. Answer export compliance in the config (`ios.config.usesNonExemptEncryption: false` when that is true), so TestFlight does not ask.
   - Google Play Console: create the app with package `<android-package>`.
2. **The GitHub environment.** In the app repo's settings, add an environment (for example `release`; every release workflow uses it). Deployment branches: `main` only. Secret `EXPO_TOKEN`: the robot token from your secret manager.
3. **The release workflows.** iOS build, Android build, Android upload, OTA, and the preview-build workflow ([EAS build profiles](#eas-build-profiles)). All `workflow_dispatch` only, `main` only, in the environment from step 2.
4. **The Android upload keystore.** Create it once with `eas credentials -p android`, with the token injected for that command (Android → production → Keystore → set up a new keystore). Workflow builds are `--non-interactive` and cannot create one. Never replace it: Play rejects bundles signed with a different upload key.
5. **The Play service account, through Workload Identity Federation.** In your infrastructure as code (OpenTofu or Terraform): a service account for Play releases with no key, and a workload identity provider that trusts only this repo's jobs in the GitHub environment from step 2. Then in Play Console, **Users and permissions → Invite new users**: the service account, access to this app only, with **Release apps to testing tracks**, **Manage testing tracks and edit tester lists** and **View app information**. Never "Release to production".
6. **The first Play release, by hand.** Google's API cannot enrol Play App Signing or roll out a new app's first release. Run **Android** (build only). Then in Play Console: **Testing → Internal testing → Create new release**, Play App Signing on with a Google-generated key, upload the AAB from its EAS build page, and start the rollout. **Android upload** fails until this release and step 5 are done.
7. **App links.** Once Play App Signing is on, add the SHA-256 of every app signing certificate Play lists to the API's `assetlinks.json` setting. Add the upload certificate only if you also distribute builds signed with it directly, such as a `preview` APK.
8. **FCM.** Upload the FCM v1 service account key to EAS (the project's Android credentials). Keep a copy in your secret manager, never in the repo.
