# Process video

Built by [McCauley Studios](https://mccauley.io), shared through [Goodies](https://github.com/alecmccauley/goodies).

Turn a recording into a vertical video with word-highlighted captions, shorter pauses and your own visual style. An optional local scan blurs detected email addresses and URLs you choose. An optional handoff uploads finished videos and transcripts for a publishing agent.

This is a self-contained skill and CLI. It does not require a company account, 1Password, Docker or a publishing service to edit a video.

## Contents

- [Setup](#setup)
- [Try it without an API key](#try-it-without-an-api-key)
- [Prepare and process a recording](#prepare-and-process-a-recording)
- [Branding and captions](#branding-and-captions)
- [Transcription and spelling](#transcription-and-spelling)
- [Privacy review](#privacy-review)
- [Progress, outputs and resume](#progress-outputs-and-resume)
- [Install as a skill](#install-as-a-skill)
- [Optional publishing handoff](#optional-publishing-handoff)
- [Development and limits](#development-and-limits)

## Setup

### Apple Silicon Mac — recommended

Install these once:

| Requirement | Purpose |
| --- | --- |
| Node **26** and pnpm **10** | TypeScript CLI and dependencies; the package pins pnpm 10.34.6 |
| FFmpeg and ffprobe | Probe, prepare, trim and encode media; use a recent build with VideoToolbox and `scale_vt` for HDR phone clips |
| Google Chrome | Render captions and blur layers; installed Mac Chrome is detected automatically |
| Xcode command-line tools / Swift | Apple's local Vision OCR; unnecessary when using `--skip-privacy` |
| Your own OpenAI API key | Live transcription only; unnecessary with `--transcript`, `--dry-run` or a complete resume |

Using Homebrew for media tools:

```sh
brew install ffmpeg
brew install --cask google-chrome
xcode-select --install
```

Use your preferred Node version manager to activate Node 26, then install the pinned pnpm if needed:

```sh
node --version
npm install --global pnpm@10.34.6
git clone https://github.com/alecmccauley/goodies.git
cd goodies
pnpm install --frozen-lockfile
pnpm video --help
```

Provide `OPENAI_API_KEY` in the process environment through your shell or secret manager. Do not put it in a preset or commit it. For example, a private env file can be loaded explicitly by Node:

```sh
# Create this file outside the checkout using an editor, with your own key:
# OPENAI_API_KEY=your-value
chmod 600 "$HOME/.config/goodies/transcription.env"
node --env-file="$HOME/.config/goodies/transcription.env" \
  skills/process-video/pipeline/scripts/video.mjs /absolute/path/prepared.mov
```

Any secret manager that injects environment variables works, including an externally invoked `op run`. The pipeline does not search for 1Password accounts or load another project's credentials.

### Linux

Linux is a secondary, not yet end-to-end verified target for this export. The core pipeline has a CPU rendering path. Install Node 26, pnpm 10, FFmpeg/ffprobe and Chrome's required system libraries. Set `CHROME_HEADLESS_SHELL` to a compatible browser executable, or allow Remotion to download its browser on first render. See [Remotion's Linux prerequisites](https://www.remotion.dev/docs/miscellaneous/linux-dependencies).

For local OCR, install [uv](https://docs.astral.sh/uv/getting-started/installation/) and run:

```sh
uv sync --locked --project skills/process-video/pipeline/ocr
```

This uses Python 3.11 and PaddleOCR CPU wheels; models download on first scan. `--skip-privacy` avoids this dependency. Windows is not a supported target. HDR preparation currently requires native macOS; convert HDR to BT.709 SDR before using the Linux path. Containers are not packaged in this export.

## Try it without an API key

From the repository root:

```sh
bash skills/process-video/pipeline/scripts/make-fixture.sh
pnpm video skills/process-video/pipeline/fixtures/synthetic.mov \
  --transcript skills/process-video/pipeline/fixtures/words.json \
  --skip-privacy
```

This creates a synthetic three-second test pattern and a matching timed transcript, then exercises the renderer. No real footage, API key, OCR models, storage credentials or webhook is used. The output path is printed on completion. The default browser may be downloaded if none is configured.

## Prepare and process a recording

The processing input must be an unrotated **1080×1920 MOV with audio**. The preparation helper accepts other file containers and dimensions, including rotated phone recordings:

```sh
pnpm video:prepare /absolute/path/recording.MOV --out /absolute/path/prepared.mov
pnpm video /absolute/path/prepared.mov --dry-run
pnpm video /absolute/path/prepared.mov
```

Preparation produces a new 30 fps, square-pixel, portrait MOV with stereo 48 kHz audio. It fits the entire picture inside the canvas, adding black bars when the source is not portrait. It does not crop to follow a speaker. Tagged HLG/PQ phone HDR is converted through macOS VideoToolbox; inspect colour and orientation after conversion. An existing output is never overwritten. Unsupported rotation, anamorphic pixels or HDR on Linux fail with guidance rather than silently distorting the source.

Already-compatible recordings can skip preparation. Processing normalizes timing, transcribes speech, removes pauses over 0.75 seconds with 0.15-second leading and 0.2-second trailing padding, then renders captions and selected blurs. You can tune these values in a preset. Audio is preserved and retimed with the video; this does not perform speaker identification, voice isolation or music removal.

For a talking-head clip you do not want scanned:

```sh
pnpm video /absolute/path/prepared.mov --skip-privacy
```

For captions with only leading/trailing trimming and **without** internal pause removal, call the underlying CLI:

```sh
pnpm --dir skills/process-video/pipeline process /absolute/path/prepared.mov
```

That lower-level mode outputs MOV; the standard `pnpm video` workflow produces the MP4 used by publishing handoff.

## Branding and captions

Copy the default preset next to itself so its relative vocabulary path remains valid:

```sh
cp skills/process-video/pipeline/presets/standard.json \
   skills/process-video/pipeline/presets/my.local.json
```

Edit its `branding` and `captions` sections. Example:

```json
{
  "captions": { "topPercent": 20 },
  "branding": {
    "textColor": "#FFFFFF",
    "backgroundColor": "#171717",
    "highlightColor": "#52525B",
    "fontFamily": "Public Sans",
    "fontSize": 64,
    "fontWeight": 600,
    "paddingX": 24,
    "paddingY": 16,
    "borderRadius": 12
  }
}
```

This is a **fragment** of the preset: keep its version, name, speech, render, privacy and vocabulary fields. Then:

```sh
pnpm video /absolute/path/prepared.mov \
  --preset skills/process-video/pipeline/presets/my.local.json
```

Colours accept six- or eight-digit hex, including alpha. Font size is 16–120 pixels; weights are 100–900 in increments of 100; padding and radius are 0–120 pixels. Public Sans is included locally at all supported weights. Another font family must be installed or bundled by you; changing its name does not download a font. `captions.topPercent` sets the top edge from 0 to 90 percent of the portrait canvas. Preview your font size and placement on the target social app; long captions or extreme settings can overlap a face or interface.

Defaults are neutral. No private brand tokens, logos or assets are required. A partial `branding` object inherits missing defaults. If you move a preset, update `vocabularyFile` relative to its new location.

## Transcription and spelling

Live transcription sends **extracted audio** to OpenAI using `whisper-1` for word timestamps; it does not send your video frames. Usage is billed to your account. The audio upload limit is 25 MB, roughly 50 minutes at the pipeline's 64 kbps extraction rate; long recordings need splitting before processing.

**Model lifecycle:** OpenAI currently lists `whisper-1` for shutdown on **February 26, 2027**. This adapter will need replacement before then; newer transcription models are not a drop-in word-timestamp substitute. See [OpenAI's deprecation schedule](https://developers.openai.com/api/docs/deprecations). You can always provide a word-timed transcript from another source:

```json
[
  { "word": "Hello", "start": 0.25, "end": 0.7 },
  { "word": "world", "start": 0.7, "end": 1.2 }
]
```

```sh
pnpm video /absolute/path/prepared.mov --transcript /absolute/path/words.json
```

Times are seconds on the prepared source timeline. The array contains individual words with valid nonnegative start/end values. Transcription failures preserve local work; do not invent missing words or timings to make a run pass.

[pipeline/vocabulary.json](pipeline/vocabulary.json) provides a small software terminology example. Add your names and product spellings there, or use `--vocabulary /absolute/path/vocabulary.json`:

```json
{
  "terms": ["Example Studio", "Next.js"],
  "corrections": {
    "Next js": "Next.js",
    "Example Studdio": "Example Studio"
  }
}
```

Terms become transcription hints and capitalization corrections. Explicit aliases are case-insensitive whole-word/phrase matches; they preserve timestamps and do not cross sentence breaks or long pauses. Avoid ambiguous aliases such as `cloud → Claude` unless your context guarantees that meaning. Use `{"terms": [], "corrections": {}}` to disable vocabulary changes. For many-to-many contractions, use `{ "replacement": "pnpm monorepos", "sourceWords": [4, 2] }` for the six-word alias `p m p m auto repos`: each count states how many input words map to that output word.

## Privacy review

By default, local OCR samples **two frames per second**, plus the final frame. On macOS it uses Apple Vision; Linux uses PaddleOCR. The first pass lists detected URLs and timestamps. Choose the IDs you want hidden, or submit an empty selection to keep them visible. Email addresses are blurred automatically. Rendering reuses the saved detections; it does not rescan the whole recording frame by frame.

For noninteractive agents, the run waits for `selectedIds` in `<clip>.work/url-review.json`. Set it to listed IDs, or `[]` after deciding no URL should be hidden. Preserve the candidates. URL IDs are specific to that recording.

`--skip-privacy` bypasses the scan and review completely. The report then says `not scanned`, rather than claiming the clip is free of sensitive information.

This is a convenience scanner. It can miss misread or briefly visible text. It does **not** automatically hide phone numbers, credentials, keys or arbitrary confidential content. No broad AI text review is active. Review recordings yourself before publishing.

## Progress, outputs and resume

Each run uses a new dated directory under `pipeline/output/`, or the path supplied with `--out`. It contains:

| Artifact | Use |
| --- | --- |
| `clip - snappy.mp4` | Finished captioned video |
| `clip - snappy.json` | Timed words, durations, settings and processing report; required for handoff |
| `clip.work/` | Local checkpoints, transcript, privacy choices and `progress.jsonl` |
| Privacy previews, when generated | Before/after checks for detections |

Progress is streamed and saved on disk. No overall processing deadline is imposed. API calls and delivery attempts have bounded timeouts; failure exits retain useful checkpoints. Processing files use private permissions and are ignored by Git. Keep all generated media and any manually created transcripts in ignored directories or outside the checkout.

To re-render after a completed scan or an explicit privacy skip:

```sh
pnpm video /absolute/path/prepared.mov \
  --resume /absolute/path/previous-run/prepared.work \
  --out /absolute/path/new-run
```

Resume retains saved words, vocabulary and privacy choices. A `--preset` override can change styling. Partial OCR resume is not supported; `--resume` cannot be combined with `--vocabulary`. The original input must still exist. Keep the original until you have reviewed the result.

## Install as a skill

With the full repository installed, from its root:

```sh
mkdir -p ~/.codex/skills
if [ ! -e ~/.codex/skills/process-video ] && [ ! -L ~/.codex/skills/process-video ]; then
  ln -s "$PWD/skills/process-video" ~/.codex/skills/process-video
else
  echo "A process-video skill already exists; choose which installation to keep."
fi
```

Open a new chat and invoke `$process-video`. The agent reads [SKILL.md](SKILL.md) and uses the same CLI, preset and vocabulary as a manual run.

If your skill installer copies only a subdirectory, install the **whole** `skills/process-video` directory from `alecmccauley/goodies`. Then install its standalone application:

```sh
cd ~/.codex/skills/process-video/pipeline
pnpm install --frozen-lockfile
pnpm video --help
```

The examples elsewhere in this guide run from the repository root. From an installed skill's `pipeline/` directory, use `pnpm video` as shown, but shorten repository-relative file paths: `presets/standard.json`, `presets/my.local.json`, `fixtures/synthetic.mov`, `fixtures/words.json` and `scripts/make-fixture.sh`. For example:

```sh
cp presets/standard.json presets/my.local.json
# Edit branding in presets/my.local.json, then:
pnpm video /absolute/path/prepared.mov --preset presets/my.local.json --skip-privacy
```

An agent request can be: “Use $process-video to edit this talking-head clip with teal caption highlights. Save an ignored custom preset, skip privacy scanning, and do not publish.” The skill produces a local video; it does not contact a publishing endpoint.

All references and runtime source are inside the skill folder. Other agents can read `SKILL.md` from their own skill directory; tool execution and system dependencies are still required. No existing private skill installation is replaced automatically.

## Optional publishing handoff

You do not need S3, AWS or Hookdeck to process videos. When you want to deliver finished work, follow [the handoff setup and contract](references/handoff.md). The recipient name, bucket and account are yours to configure. No publishing agent or social scheduler is included.

The handoff uploads only the final MP4 and a word-timed `transcript.json`, plus equivalents for the first 179 seconds when the full video is longer. These objects must be publicly readable. It verifies hashes and public access before sending a version-4 event. A clip already within 179 seconds uses the same objects for full and Shorts records.

## Development and limits

```sh
pnpm check
```

Tests use fictional data and do not call live transcription or publishing APIs. FFmpeg integration tests check frame/audio alignment. A real synthetic render is a separate smoke check using the demo above. The preferred tested runtime is native Apple Silicon; Linux uses software rendering and may be slower. Native Mac rendering requires VideoToolbox H.264 and Chrome ANGLE. HTML layout and JavaScript still use the CPU.

`VIDEO_RENDER_CONCURRENCY` can override the default of two workers, within the available CPU count. More workers can increase GPU contention. `VIDEO_OCR_ENGINE=vision|paddle` selects a scanner explicitly. Browser downloads and OCR model caches need disk space and network on first use.

The source is MIT licensed, while dependencies retain their own terms. **Remotion may require a Company License.** Read [third-party notices](THIRD_PARTY_NOTICES.md) before commercial use. Public Sans's font license is included under `licenses/`.
