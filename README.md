<a href="https://mccauley.io">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/brand/mccauley-studios-wordmark-dark.png">
    <img src="assets/brand/mccauley-studios-wordmark-light.png" alt="McCauley Studios" width="240">
  </picture>
</a>

# Goodies

Reusable tools, prompts and agent skills from [McCauley Studios](https://mccauley.io), shared from our day-to-day software work.

## Table of contents

| Goodie | What it does | Start here |
| --- | --- | --- |
| **Process video** | Turns a recording into a captioned vertical video, removes pauses, optionally blurs emails and selected URLs, and optionally delivers full videos and Shorts through S3 + Hookdeck. | [Setup and usage](skills/process-video/README.md) · [Agent skill](skills/process-video/SKILL.md) |
| **Docked keyboard composer** | A reusable prompt for shared keyboard handling, docked message composers and consistent mobile forms. | [Copy the prompt](prompts/docked-keyboard-composer.md) |
| **Humanize writing** | An agent skill that reviews and revises prose so it reads as written by a person: removes AI-writing patterns, restores specifics and checks facts, with a pattern catalogue, format notes and a standard-library scanner. | [Agent skill](skills/humanize-writing/SKILL.md) |
| **Product voice** | An agent skill for product and interface writing: our voice, sentence case, outcome-naming labels, blame-free errors, honest numbers and a publishing test for updates and proposals. | [Agent skill](skills/product-voice/SKILL.md) |
| **Expo mobile app** | An agent skill and reference set for building, reviewing and releasing Expo React Native apps to one standard: pinned stack, role-based tokens, keyboard and text entry, navigation, auth, push, deep links, OTA and the runtime fingerprint, EAS builds, TestFlight, keyless Play uploads and on-demand simulator testing. | [Agent skill](skills/expo-mobile-app/SKILL.md) · [Standard](skills/expo-mobile-app/references/standard.md) |

## Use a prompt

Copy the [docked keyboard composer prompt](prompts/docked-keyboard-composer.md) into your coding agent while working in your mobile app repository. It starts with an inventory and a plan for your review, then covers implementation and device checks.

## Video quick start

On an Apple Silicon Mac, install Node **26**, pnpm **10**, FFmpeg, Chrome and the Xcode command-line tools. See the [full setup guide](skills/process-video/README.md#setup) for exact requirements and Linux notes.

```sh
git clone https://github.com/alecmccauley/goodies.git
cd goodies
pnpm install --frozen-lockfile

# Prepare a phone recording without altering the original.
pnpm video:prepare /absolute/path/recording.MOV --out /absolute/path/prepared.mov

# Supply your own OPENAI_API_KEY through your shell or secret manager.
pnpm video /absolute/path/prepared.mov --dry-run
pnpm video /absolute/path/prepared.mov
```

The [credential-free demo](skills/process-video/README.md#try-it-without-an-api-key) exercises the actual renderer with a synthetic clip. No publishing account is required to edit videos.

## Install the agent skill

After cloning and installing dependencies, register the complete skill folder with Codex:

```sh
mkdir -p ~/.codex/skills
if [ ! -e ~/.codex/skills/process-video ] && [ ! -L ~/.codex/skills/process-video ]; then
  ln -s "$PWD/skills/process-video" ~/.codex/skills/process-video
else
  echo "A process-video skill already exists; choose which installation to keep."
fi
```

Run this from the `goodies` checkout. If that destination already exists, choose which installation you want to keep; do not overwrite it blindly. Start a new Codex chat and ask:

> Use $process-video to edit /absolute/path/recording.mov. Remove pauses and use my brand colours.

Other skill-capable agents can use the same `SKILL.md`. The `humanize-writing`, `product-voice` and `expo-mobile-app` folders install the same way; link each folder by its own name. Keep the **entire** `skills/process-video` directory: its pipeline and references are part of the skill. [Standalone installation](skills/process-video/README.md#install-as-a-skill) also works without the rest of this repository.

## Customization and data

- [Brand colours, typography and subtitle placement](skills/process-video/README.md#branding-and-captions)
- [Transcription vocabulary](skills/process-video/README.md#transcription-and-spelling)
- [Privacy review and resumable processing](skills/process-video/README.md#privacy-review)
- [Optional S3 and webhook handoff](skills/process-video/references/handoff.md)

Credentials, recordings and processing output are not included. Transcription sends extracted audio to OpenAI unless you supply a timed transcript. OCR runs locally. Uploading is a separate, explicit command; only final videos and their transcripts are published.

## Development and licensing

```sh
pnpm check
```

This repository's original code is [MIT licensed](LICENSE). **Remotion has its own license and may require a paid Company License**; the repository license does not change dependency terms. See [third-party notices](THIRD_PARTY_NOTICES.md). The OpenAI transcription service is separately billed.

---

For help building software or automating a workflow, [get in touch with McCauley Studios](https://mccauley.io).
