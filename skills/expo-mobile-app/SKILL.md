---
name: expo-mobile-app
description: "Build, review and release Expo React Native apps to a single standard: pinned stack, role-based tokens, native keyboard and text-entry pattern, navigation surfaces, auth, push, deep links, drafts, offline reads, OTA and the runtime fingerprint, EAS builds, TestFlight, keyless Play uploads and on-demand simulator testing. Use when starting a new Expo app, adding a native module or OTA update, setting up or reviewing a mobile release pipeline, or auditing an Expo app against these rules, even if they don't name this skill."
---

# Expo mobile app

**Inputs:** the app or repository to build, review or release, the platforms it targets, and any decisions already made (brand, backend, store accounts).

**Outputs:** code, configuration or review notes that follow the standard, each deviation named with its reason, and every step that needs an account owner's approval flagged instead of taken.

## When to use which reference

| Task | Read |
| --- | --- |
| Decide how something should work: stack, tokens, navigation, keyboard, auth, push, links, drafts, offline, OTA | [standard](references/standard.md) |
| Start a new app, or add the first test and tooling layers | [new-expo-app](references/new-expo-app.md) |
| Build, upload, publish an OTA update, roll back, or set up store accounts and CI | [release](references/release.md) |
| Implement or audit the docked keyboard composer | [docked keyboard composer prompt](https://github.com/alecmccauley/goodies/blob/main/prompts/docked-keyboard-composer.md) |

Read the standard first. The other two assume it.

## Core principles

- **Pin everything.** Exact versions, no ranges. A range can move the runtime fingerprint on a fresh install and strand an OTA update.
- **The fingerprint decides what ships over the air.** JS, styles and bundled assets go by OTA. Native modules, permissions, config plugins and SDK upgrades need a new store build. Group native changes into one planned build and record the expected fingerprint in the same PR.
- **Tokens, not colours.** Role-based CSS variables from one generated table. No hex values and no opacity-modified colours on native, with tests that fail when someone adds one.
- **One text-entry pattern.** A docked Composer for conversations, inline fields with a docked action for forms, and a full-screen editor for long text. Never rely on a keyboard inset that only one platform reads.
- **Finish every state.** Loading, empty, error and success, the largest text size and a stable parent for every deep-linked screen.
- **Release by hand, through workflows.** Builds and OTA updates run from manually dispatched workflows on `main`, with the Expo token held in a protected GitHub environment and Play uploads keyless through Workload Identity Federation. Publish to `preview` first.
- **Run simulator checks on demand.** An on-demand iOS Simulator and Android Emulator pass on a dedicated Mac with shared Maestro flows. Never make that Mac a CI runner.

## Rules for the agent using this skill

- Builds, store uploads, OTA publishes and rollbacks need explicit authorization for that target, as the table in [release](references/release.md#who-may-start-what) sets out. Preparing a workflow run is not permission to start it. A production publish or rollback needs the account owner's explicit OK, with the one exception that table names.
- Do not add permission strings, entitlements or native modules without the account owner's approval. Say what they move in the fingerprint.
- Never save the Expo token, store keys or service account keys in the repository or on a dev machine. Read them from a secret manager for a single command.
- Do not upgrade the Expo SDK or React Native as a side effect of other work.
- Keep examples fictional. Use `example.test` hosts and placeholder ids.
