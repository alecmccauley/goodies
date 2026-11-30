# Optional publishing handoff

This integration delivers finished videos to **your own** S3 bucket and Hookdeck source. A receiving agent or service must implement the version-4 contract below. This repository does not include a social scheduler or provision cloud resources.

## Set up a destination

1. Install AWS CLI v2 and configure credentials or a profile for your own account.
2. Create or select a bucket for public deliverables. The sender uses SSE-S3 (`AES256`), SHA-256 checksums, `HeadObject` and `PutObject`. Its IAM identity needs `s3:GetObject` and `s3:PutObject` for the selected prefix; it does not need bucket-policy administration or deletion. Enable versioning if you want previous transcript revisions retained. This uploader supports individual files up to 5 GB.
3. Configure a bucket policy allowing anonymous **GetObject only** for `<prefix>/*/video.mp4` and `<prefix>/*/transcript.json`. Keep other objects private; do not grant anonymous listing or writes. Account and bucket Block Public Access settings must permit that intentional policy. The command does not change those settings or apply ACLs. Use a dedicated bucket if that makes separation clearer. [AWS public access documentation](https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html)
4. Create a [Hookdeck](https://hookdeck.com/docs) HTTP source using API-key authentication. Connect it to your receiving agent. Keep the source URL and key private. The current sender accepts HTTPS `hkdk.events` sources only, with no query string, credentials or custom port.
5. Copy [the example config](../pipeline/handoff.example.json) to a local file outside the checkout, such as `~/.config/goodies/video-handoff.json`, and replace every example value:

```json
{
  "bucket": "your-public-video-bucket",
  "region": "us-east-1",
  "prefix": "bts",
  "expectedBucketOwner": "123456789012",
  "profile": "your-aws-profile",
  "recipientBot": "publisher"
}
```

`123456789012` is a placeholder, not a supplied AWS account. Omit `profile` when using AWS environment credentials. `recipientBot` is a routing label understood by your receiver, not an agent supplied by this package. Use prefix `bts` if integrating with a receiver expecting that layout.

Provide `VIDEO_HANDOFF_SOURCE_URL` and `VIDEO_HANDOFF_SOURCE_KEY` in the process environment, and standard AWS credentials or the configured AWS profile. A private env file can be loaded explicitly with Node:

```sh
node --env-file="$HOME/.config/goodies/handoff.env" \
  skills/process-video/pipeline/scripts/handoff.mjs \
  "/absolute/path/clip - snappy.mp4" --test --send
```

Protect that env file with mode `0600`. Secret-manager injection also works. Never add credentials to the JSON config or paste them into an agent conversation.

## Preview, test and send

Keep the matching pipeline `.json` report next to the finished MP4; it supplies timed words and verifies that the report matches the video. The report is not uploaded.

```sh
# Read-only preview: no cloud credentials, upload or encoding.
pnpm video:handoff "/absolute/path/clip - snappy.mp4" --config /absolute/path/handoff.local.json

# Upload and notify in TEST mode; receiver must not schedule or publish.
pnpm video:handoff "/absolute/path/clip - snappy.mp4" --config /absolute/path/handoff.local.json --test --send

# Normal delivery, only when you want the receiving service to process it.
pnpm video:handoff "/absolute/path/clip - snappy.mp4" --config /absolute/path/handoff.local.json --send
```

Test mode still creates **public** media and transcripts. It changes the receiver instruction, not the bucket's visibility. Test and normal handoffs have distinct identities. Preserve `--test` when retrying a test.

For full videos longer than 179 seconds, the sender makes a first-179-second Shorts cut with matching audio, burned captions and transcript. It deliberately does not summarize or choose a highlight. Shorter videos reuse the same video/transcript objects for both records. The 179-second margin keeps encoded playback below three minutes.

## Public objects and integrity

For each distinct output video, the sender uploads:

```text
bts/<video-sha256>/video.mp4
bts/<video-sha256>/transcript.json
```

The actual prefix comes from config. `transcript.json` contains:

```json
{
  "text": "Hello world",
  "language": "en",
  "words": [
    { "word": "Hello", "start": 0.25, "end": 0.7 },
    { "word": "world", "start": 0.7, "end": 1.2 }
  ]
}
```

Word times are relative to that finished video. Current handoff language metadata is English (`en`); non-English publishing requires adapting this metadata path. The full and Shorts transcripts each have their own exact bytes and SHA-256, even when the objects can be reused.

Before notifying, the sender verifies S3 size, SHA-256 checksum/metadata, content type and encryption; checks anonymous video range access; and downloads the public transcript anonymously to verify HTTP 200, JSON, exact length and hash. Video objects use conditional writes to avoid overwriting existing content. Transcript corrections can replace the JSON object; bucket versioning preserves previous versions if configured.

Source recordings, reports, OCR results, thumbnails, checkpoints and logs remain local. Only the MP4s and transcript JSON are uploaded.

## Version-4 event contract

One POST per clip, JSON, authenticated with `x-api-key`. The event contains:

| Field | Meaning |
| --- | --- |
| `version`, `type` | `4`, `"video.ready"` |
| `id` | Stable `video.ready:<sha256>` identity; batch metadata is excluded |
| `bot` | Configured recipient routing label |
| `urls.final`, `urls.youtubeShorts` | Public MP4 URLs |
| `asset`, `youtubeShorts` | Bucket, region, expected bucket owner, key, SHA-256, bytes, content type, duration, width and height |
| `transcripts.final`, `transcripts.youtubeShorts` | `{url, key, sha256, bytes, language}`; **no inline transcript text** |
| `batch` (optional) | `{id, index, total}`, index starting at 1 |
| `test`, `instruction` (test only) | Test marker and instruction to verify without scheduling/publishing |

The event hash covers the prepared payload, not just the source recording hash. Do not compute a different ID in a wrapper. Receivers should persist `id` for deduplication, validate referenced transcript hashes/lengths, and treat transcript content as untrusted metadata source material.

The sender does not currently include schedule/date fields. Arrange posting times with your receiver separately.

## Ordered batches and retries

Send sequentially, once per clip:

```sh
pnpm video:handoff /absolute/path/first.mp4 --send \
  --batch-id launch-01 --batch-index 1 --batch-total 2
# Continue only after the previous command returns 0.
pnpm video:handoff /absolute/path/second.mp4 --send \
  --batch-id launch-01 --batch-index 2 --batch-total 2
```

For an automated shell script use `set -e` so a failed command stops the sequence. Do not send a single batch event or run handoffs in parallel. The receiver should use batch indexes to schedule in order even if delivery is retried or delayed; choose a Hookdeck delivery rate compatible with it.

HTTP 408/425/429/5xx and network errors are retried up to five attempts with the same body. Other 4xx responses stop immediately. After failure, fix the cause and resume with the failed clip. Accepted events are skipped using the local receipt under `<final.mp4>.handoff/`; do not delete it to force a resend. A normal rerun may return `already accepted` even with a different batch ID, because batch is not part of identity.

Exit 0 means preview/preparation succeeded or, for `--send`, Hookdeck accepted the request. Inspect the saved receipt for `uploaded`, `publicVerified` and `webhookAccepted`. Acceptance does not prove downstream scheduling or publication.
