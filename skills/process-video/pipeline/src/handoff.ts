import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  open,
  readFile,
  rename,
  rm,
} from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parseProbe, run } from "./media.js";
import { inspectShorts, prepareShorts } from "./shorts.js";

/** Nonsecret destination settings. Source authentication is injected by op run. */
export type HandoffConfig = {
  bucket: string;
  region: string;
  prefix: string;
  expectedBucketOwner: string;
  profile?: string;
  recipientBot: string;
};

/** Process/network boundaries; production always uses argv, never a shell. */
export type HandoffDeps = {
  run: (program: string, args: string[]) => Promise<{ stdout: string }>;
  fetch: typeof fetch;
  env: NodeJS.ProcessEnv;
  prepareShorts: typeof prepareShorts;
  sleep: (milliseconds: number) => Promise<void>;
};

/** Optional position of a clip within an ordered batch; index is 1-based. */
export type HandoffBatch = { id: string; index: number; total: number };

const maxBytes = 5_000_000_000; // Conservative 5 GB single-PutObject limit.
const sha256 = (data: string | Buffer) =>
  createHash("sha256").update(data).digest("hex");
const checksum = (hex: string) => Buffer.from(hex, "hex").toString("base64");
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Expected a JSON object");
  return value as Record<string, unknown>;
};

/** Reject secret-bearing/unknown fields instead of forwarding arbitrary config. */
export function parseHandoffConfig(value: unknown): HandoffConfig {
  const data = record(value);
  const rules = {
    bucket: /^(?!\d+\.\d+\.\d+\.\d+$)[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/,
    region: /^[a-z]{2}(?:-[a-z]+)+-\d$/,
    prefix: /^[a-zA-Z0-9][a-zA-Z0-9/_-]*$/,
    expectedBucketOwner: /^\d{12}$/,
    profile: /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/,
    recipientBot: /^[a-z][a-z0-9-]{0,63}$/,
  };
  if (Object.keys(data).some((key) => !Object.hasOwn(rules, key)))
    throw new Error(
      "Unknown handoff config field; credentials belong in runtime environment variables",
    );
  for (const [key, pattern] of Object.entries(rules)) {
    if (key === "profile" && data[key] === undefined) continue;
    if (typeof data[key] !== "string" || !pattern.test(data[key]))
      throw new Error(`Invalid handoff config ${key}`);
  }
  return {
    ...(data as HandoffConfig),
    prefix: (data.prefix as string).replace(/\/+$/, ""),
  };
}

/** Batch membership is metadata only; it never changes a clip's identity. */
export function parseBatch(value: unknown): HandoffBatch {
  const data = record(value);
  const { id, index, total } = data;
  if (
    Object.keys(data).some((key) => !["id", "index", "total"].includes(key)) ||
    typeof id !== "string" ||
    !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/.test(id) ||
    !Number.isInteger(index) ||
    !Number.isInteger(total) ||
    (total as number) < 1 ||
    (total as number) > 1000 ||
    (index as number) < 1 ||
    (index as number) > (total as number)
  )
    throw new Error(
      "Invalid batch: id must be 1-64 letters, digits or . _ : - characters and 1 <= index <= total <= 1000",
    );
  return { id, index: index as number, total: total as number };
}

async function digestFile(file: string) {
  const hash = createHash("sha256");
  let firstByte: number | undefined;
  for await (const chunk of createReadStream(file)) {
    firstByte ??= chunk[0];
    hash.update(chunk);
  }
  if (firstByte === undefined) throw new Error("The finished video is empty");
  return { hash: hash.digest("hex"), firstByte };
}

async function loadVideo(
  path: string,
  config: HandoffConfig,
  deps: HandoffDeps,
) {
  const before = await lstat(path);
  if (!before.isFile() || before.size < 1 || before.size > maxBytes)
    throw new Error(
      "Handoff supports regular finished files up to 5 GB (5,000,000,000 bytes); larger files require a multipart workflow",
    );
  const { stdout } = await deps.run("ffprobe", [
    "-v",
    "error",
    "-show_streams",
    "-show_format",
    "-of",
    "json",
    path,
  ]);
  const { metadata } = parseProbe(stdout);
  const probe = JSON.parse(stdout) as {
    format?: { duration?: string };
    streams: { codec_type: string; duration?: string }[];
  };
  const playbackDurationSeconds = Math.max(
    metadata.duration,
    ...[
      probe.format?.duration,
      ...probe.streams
        .filter(
          ({ codec_type }) => codec_type === "video" || codec_type === "audio",
        )
        .map(({ duration }) => duration),
    ]
      .map(Number)
      .filter((duration) => Number.isFinite(duration) && duration > 0),
  );
  const { hash, firstByte } = await digestFile(path);
  const after = await lstat(path);
  if (
    before.size !== after.size ||
    before.mtimeMs !== after.mtimeMs ||
    before.ino !== after.ino
  )
    throw new Error("The finished video changed while preparing the handoff");
  const asset = {
    bucket: config.bucket,
    region: config.region,
    expectedBucketOwner: config.expectedBucketOwner,
    key: `${config.prefix}/${hash}/video.mp4`,
    sha256: hash,
    bytes: before.size,
    contentType: "video/mp4",
    durationSeconds: metadata.duration,
    width: metadata.width,
    height: metadata.height,
  };
  // Regional path-style endpoints support dotted bucket names over HTTPS.
  const domain = config.region.startsWith("cn-")
    ? "amazonaws.com.cn"
    : "amazonaws.com";
  const publicUrl = (key: string) =>
    `https://s3.${config.region}.${domain}/${encodeURIComponent(config.bucket)}/${key.split("/").map(encodeURIComponent).join("/")}`;
  // The transcript lives beside its video, so one public folder holds both.
  const transcriptKey = `${config.prefix}/${hash}/transcript.json`;
  return {
    path,
    asset,
    url: publicUrl(asset.key),
    transcriptKey,
    transcriptUrl: publicUrl(transcriptKey),
    firstByte,
    playbackDurationSeconds,
  };
}

async function readTranscript(input: string, duration: number) {
  let report: Record<string, unknown>;
  try {
    report = record(
      JSON.parse(await readFile(input.replace(/\.mp4$/i, ".json"), "utf8")),
    );
  } catch {
    throw new Error("A matching transcript report is required for handoff");
  }
  if (typeof report.output !== "string" || resolve(report.output) !== input)
    throw new Error("The final report does not match this video");
  const trim = record(report.trim);
  if (
    typeof trim.start !== "number" ||
    typeof trim.end !== "number" ||
    !Number.isFinite(trim.start) ||
    !Number.isFinite(trim.end) ||
    trim.start < 0 ||
    trim.end <= trim.start ||
    Math.abs(trim.end - trim.start - duration) > 1 / 30
  )
    throw new Error("The final report does not match the video duration");
  if (!Array.isArray(report.words))
    throw new Error("The matching transcript report must contain timed words");
  const offset = trim.start;
  let previousStart = -Infinity;
  const words = report.words.map((value: unknown) => {
    const word = record(value);
    if (
      typeof word.word !== "string" ||
      !word.word.trim() ||
      typeof word.start !== "number" ||
      typeof word.end !== "number" ||
      !Number.isFinite(word.start) ||
      !Number.isFinite(word.end) ||
      word.start < offset - 1 / 30 ||
      word.end < word.start ||
      word.end > offset + duration + 1 / 30 ||
      word.start < previousStart
    )
      throw new Error("Invalid timed word in matching transcript report");
    previousStart = word.start;
    return {
      word: word.word
        .replace(/\p{Cc}/gu, " ")
        .replace(/\s+/g, " ")
        .trim(),
      start: Math.min(duration, Math.max(0, word.start - offset)),
      end: Math.min(duration, Math.max(0, word.end - offset)),
    };
  });
  return {
    text: words.map(({ word }) => word).join(" "),
    language: "en" as const,
    words,
  };
}

async function save(path: string, value: unknown) {
  const file = await open(`${path}.tmp`, "w", 0o600);
  try {
    await file.writeFile(transcriptBytes(value));
    await file.sync();
  } finally {
    await file.close();
  }
  await rename(`${path}.tmp`, path);
}

/** Exact public transcript.json bytes; event sha256/bytes are taken from this encoding. */
export function transcriptBytes(value: unknown) {
  return Buffer.from(`${JSON.stringify(value, null, 2)}\n`);
}

function describeTranscript(
  media: { transcriptKey: string; transcriptUrl: string },
  body: Buffer,
  language: "en",
) {
  return {
    url: media.transcriptUrl,
    key: media.transcriptKey,
    sha256: sha256(body),
    bytes: body.length,
    language,
  };
}

function isAwsError(error: unknown, codes: string[]) {
  if (typeof error === "object" && error && "awsCode" in error)
    return codes.includes(String(error.awsCode));
  const stderr =
    typeof error === "object" && error && "stderr" in error
      ? String(error.stderr)
      : "";
  return codes.some((code) => stderr.includes(`(${code})`));
}

/** Check only the first byte; never buffer a full public video or follow redirects. */
async function verifyPublicVideo(
  fetch: typeof globalThis.fetch,
  url: string,
  bytes: number,
  firstByte: number,
) {
  let response: Response | undefined;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    response = await fetch(url, {
      method: "GET",
      headers: { Range: "bytes=0-0" },
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    if (
      response.status !== 206 ||
      response.redirected ||
      response.headers.get("content-range") !== `bytes 0-0/${bytes}` ||
      response.headers.get("content-length") !== "1" ||
      response.headers.get("content-type") !== "video/mp4" ||
      ![null, "identity"].includes(response.headers.get("content-encoding")) ||
      !response.body
    )
      throw new Error("Invalid range response");
    reader = response.body.getReader();
    const { done, value } = await reader.read();
    if (done || value?.byteLength !== 1 || value[0] !== firstByte)
      throw new Error("Invalid first byte");
  } catch {
    throw new Error(
      "Public video verification failed; no notification was sent. The exact S3 URL must anonymously serve the uploaded MP4 without redirects.",
    );
  } finally {
    if (reader) {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    } else await response?.body?.cancel().catch(() => undefined);
  }
}

/** Fetch the small transcript anonymously and require the exact uploaded bytes. */
async function verifyPublicTranscript(
  fetch: typeof globalThis.fetch,
  url: string,
  expected: Buffer,
) {
  try {
    const response = await fetch(url, {
      method: "GET",
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    });
    const length = response.headers.get("content-length");
    if (
      response.status !== 200 ||
      response.redirected ||
      response.headers.get("content-type") !== "application/json" ||
      ![null, "identity"].includes(response.headers.get("content-encoding")) ||
      (length !== null && Number(length) !== expected.length) ||
      !Buffer.from(await response.arrayBuffer()).equals(expected)
    )
      throw new Error("Invalid transcript response");
  } catch {
    throw new Error(
      "Public transcript verification failed; no notification was sent. The exact S3 URL must anonymously serve the uploaded transcript without redirects.",
    );
  }
}

/**
 * Preview without encoding; send videos and transcript URLs after public verification.
 * Internal uploadOnly requires send authorization and stops before notification.
 * Reverification retains the saved accepted payload, including its original batch.
 */
export async function handoff(
  input: string,
  settings: unknown,
  options: {
    send?: boolean;
    test?: boolean;
    batch?: HandoffBatch;
    uploadOnly?: boolean;
  } = {},
  overrides: Partial<HandoffDeps> = {},
) {
  if (options.uploadOnly && options.send !== true)
    throw new Error("uploadOnly requires send: true");
  const config = parseHandoffConfig(settings);
  const deps: HandoffDeps = {
    run: async (program, args) =>
      run(program, args, {
        env: {
          ...process.env,
          AWS_PAGER: "",
          AWS_CLI_AUTO_PROMPT: "off",
          AWS_MAX_ATTEMPTS: "2",
          AWS_RETRY_MODE: "standard",
        },
      }),
    fetch,
    env: process.env,
    prepareShorts,
    sleep: (milliseconds) =>
      new Promise((done) => setTimeout(done, milliseconds)),
    ...overrides,
  };
  const batch = options.batch && parseBatch(options.batch);
  const inputFile = resolve(input);
  if (extname(inputFile).toLowerCase() !== ".mp4")
    throw new Error("Handoff expects a finished .mp4");
  const full = await loadVideo(inputFile, config, deps);
  const transcript = await readTranscript(
    inputFile,
    full.asset.durationSeconds,
  );
  const sourceInfo = {
    durationSeconds: full.asset.durationSeconds,
    playbackDurationSeconds: full.playbackDurationSeconds,
    sourceSha256: full.asset.sha256,
  };
  const shortsPlan = inspectShorts(inputFile, sourceInfo);
  const shortWords = transcript.words
    .filter(({ start }) => start < shortsPlan.durationSeconds)
    .map((word) => ({
      ...word,
      end: Math.min(word.end, shortsPlan.durationSeconds),
    }));
  const youtubeShortsTranscript = {
    text: shortWords.map(({ word }) => word).join(" "),
    language: "en" as const,
    words: shortWords,
  };
  const fullTranscriptBody = transcriptBytes(transcript);
  const shortsTranscriptBody = transcriptBytes(youtubeShortsTranscript);
  const buildEvent = (short: typeof full | null) => {
    const payload = {
      bot: config.recipientBot,
      urls: { final: full.url, youtubeShorts: short?.url ?? null },
      asset: full.asset,
      youtubeShorts: short?.asset ?? null,
      // URLs and integrity only; spoken text stays in the S3 object so the webhook stays small.
      transcripts: {
        final: describeTranscript(
          full,
          fullTranscriptBody,
          transcript.language,
        ),
        youtubeShorts: short
          ? describeTranscript(
              short,
              shortsTranscriptBody,
              youtubeShortsTranscript.language,
            )
          : null,
      },
      ...(options.test
        ? {
            test: true as const,
            instruction:
              "TEST ONLY: Verify receipt, both public video links, and their transcripts. Do not schedule or publish.",
          }
        : {}),
    };
    return {
      version: 4,
      type: "video.ready",
      // Deterministic per clip and independent of batch position, so every retry
      // or re-batched resend carries the same id for receiver deduplication.
      id: short
        ? `video.ready:${sha256(JSON.stringify({ version: 4, ...payload }))}`
        : null,
      ...(batch ? { batch } : {}),
      ...payload,
    };
  };
  if (!options.send)
    return {
      status: "preview",
      shortsPlan: {
        durationSeconds: shortsPlan.durationSeconds,
        frameCount: shortsPlan.frameCount,
        reusesInput: shortsPlan.reusesInput,
        generationRequired: !shortsPlan.reusesInput,
      },
      event: buildEvent(shortsPlan.reusesInput ? full : null),
    };

  let source: URL;
  try {
    source = new URL(deps.env.VIDEO_HANDOFF_SOURCE_URL ?? "");
  } catch {
    throw new Error(
      "Set VIDEO_HANDOFF_SOURCE_URL to the configured Hookdeck HTTPS source",
    );
  }
  if (
    source.protocol !== "https:" ||
    source.hostname !== "hkdk.events" ||
    source.port ||
    source.username ||
    source.password ||
    source.search ||
    source.hash ||
    source.pathname === "/"
  )
    throw new Error(
      "VIDEO_HANDOFF_SOURCE_URL must be an HTTPS hkdk.events source without credentials or query parameters",
    );
  const key = deps.env.VIDEO_HANDOFF_SOURCE_KEY;
  if (!key || key.startsWith("op://") || /[\r\n]/.test(key))
    throw new Error("Set VIDEO_HANDOFF_SOURCE_KEY in the process environment");
  let lastPercent = -10;
  const prepared = await deps.prepareShorts(
    inputFile,
    sourceInfo,
    (fraction) => {
      const percent = Math.floor(fraction * 100);
      if (percent >= lastPercent + 10) {
        console.error(JSON.stringify({ stage: "youtube-shorts", percent }));
        lastPercent = percent;
      }
    },
  );
  const short = prepared.reusesInput
    ? full
    : await loadVideo(prepared.path, config, deps);
  if (
    Math.abs(short.asset.durationSeconds - shortsPlan.durationSeconds) >
    1 / 300
  )
    throw new Error("YouTube Shorts duration does not match the planned cut");
  const event = buildEvent(short);
  if (!event.id) throw new Error("The complete video event has no identity");
  const result = { event };
  const stateDir = `${inputFile}.handoff`;
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  await chmod(stateDir, 0o700);
  const receiptPath = join(stateDir, `${event.id.split(":")[1]}.json`);
  const eventPath = receiptPath.replace(/\.json$/, ".event.json");
  const lock = `${receiptPath}.lock`;
  try {
    await mkdir(lock, { mode: 0o700 });
  } catch {
    throw new Error(
      "This handoff is already running; a stopped process may leave its receipt lock for manual removal",
    );
  }
  try {
    let receipt = {
      eventId: event.id,
      sourceHash: sha256(source.href),
      uploaded: false,
      publicVerified: false,
      webhookAccepted: false,
    };
    try {
      receipt = JSON.parse(await readFile(receiptPath, "utf8"));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    if (
      receipt.eventId !== event.id ||
      receipt.sourceHash !== sha256(source.href)
    )
      throw new Error(
        "The handoff receipt belongs to a different event or source",
      );
    if (receipt.webhookAccepted === true && !options.uploadOnly)
      return { status: "already accepted", ...result };
    if (options.uploadOnly) receipt.publicVerified = false;
    if (receipt.webhookAccepted !== true) await save(eventPath, event);
    await save(receiptPath, receipt);
    const common = [
      "--bucket",
      config.bucket,
      "--expected-bucket-owner",
      config.expectedBucketOwner,
      "--region",
      config.region,
      "--no-cli-pager",
      "--output",
      "json",
      ...(config.profile ? ["--profile", config.profile] : []),
    ];
    const aws = async (operation: string, args: string[]) => {
      try {
        return record(
          JSON.parse(
            (await deps.run("aws", ["s3api", operation, ...common, ...args]))
              .stdout,
          ),
        );
      } catch (error) {
        const awsCode = [
          "404",
          "NoSuchKey",
          "NotFound",
          "403",
          "AccessDenied",
          "PreconditionFailed",
          "412",
        ].find((code) => isAwsError(error, [code]));
        throw Object.assign(
          new Error(`S3 ${operation} failed; no notification was sent`),
          { awsCode },
        );
      }
    };
    const upload = async (media: typeof full) => {
      const { asset, path } = media;
      const head = () =>
        aws("head-object", ["--key", asset.key, "--checksum-mode", "ENABLED"]);
      let remote: Record<string, unknown>;
      try {
        remote = await head();
      } catch (error) {
        // Missing keys return 403 without ListBucket; conditional PUT cannot overwrite.
        if (
          !isAwsError(error, [
            "404",
            "NoSuchKey",
            "NotFound",
            "403",
            "AccessDenied",
          ])
        )
          throw error;
        try {
          await aws("put-object", [
            "--key",
            asset.key,
            "--body",
            path,
            "--content-type",
            "video/mp4",
            "--server-side-encryption",
            "AES256",
            "--checksum-algorithm",
            "SHA256",
            "--checksum-sha256",
            checksum(asset.sha256),
            "--metadata",
            JSON.stringify({ sha256: asset.sha256 }),
            "--if-none-match",
            "*",
          ]);
        } catch (putError) {
          if (!isAwsError(putError, ["PreconditionFailed", "412"]))
            throw putError;
        }
        remote = await head();
      }
      if (
        remote.ContentLength !== asset.bytes ||
        remote.ChecksumSHA256 !== checksum(asset.sha256) ||
        record(remote.Metadata).sha256 !== asset.sha256 ||
        remote.ServerSideEncryption !== "AES256" ||
        remote.ContentType !== "video/mp4"
      )
        throw new Error(
          "S3 object verification failed; no notification was sent and no existing object was overwritten",
        );
    };
    await upload(full);
    if (short.asset.sha256 !== full.asset.sha256) await upload(short);
    receipt.uploaded = true;
    await save(receiptPath, receipt);
    await verifyPublicVideo(
      deps.fetch,
      full.url,
      full.asset.bytes,
      full.firstByte,
    );
    if (short.asset.sha256 !== full.asset.sha256)
      await verifyPublicVideo(
        deps.fetch,
        short.url,
        short.asset.bytes,
        short.firstByte,
      );
    // Transcripts are corrections-friendly: unlike videos, a changed transcript replaces the object (the bucket is versioned).
    const publishTranscript = async (
      media: typeof full,
      body: Buffer,
      expected: { sha256: string; bytes: number },
    ) => {
      const file = join(stateDir, `${media.asset.sha256}.transcript.json`);
      const handle = await open(`${file}.tmp`, "w", 0o600);
      try {
        await handle.writeFile(body);
        await handle.sync();
      } finally {
        await handle.close();
      }
      await rename(`${file}.tmp`, file);
      const digest = sha256(body);
      if (digest !== expected.sha256 || body.length !== expected.bytes)
        throw new Error("Transcript file does not match the event metadata");
      const head = () =>
        aws("head-object", [
          "--key",
          media.transcriptKey,
          "--checksum-mode",
          "ENABLED",
        ]);
      const matches = (remote: Record<string, unknown>) =>
        remote.ContentLength === body.length &&
        remote.ChecksumSHA256 === checksum(digest) &&
        record(remote.Metadata).sha256 === digest &&
        remote.ServerSideEncryption === "AES256" &&
        remote.ContentType === "application/json";
      let remote: Record<string, unknown> | undefined;
      try {
        remote = await head();
      } catch (error) {
        if (!isAwsError(error, ["404", "NoSuchKey", "NotFound", "403"]))
          throw error;
      }
      if (!remote || !matches(remote)) {
        await aws("put-object", [
          "--key",
          media.transcriptKey,
          "--body",
          file,
          "--content-type",
          "application/json",
          "--server-side-encryption",
          "AES256",
          "--checksum-algorithm",
          "SHA256",
          "--checksum-sha256",
          checksum(digest),
          "--metadata",
          JSON.stringify({ sha256: digest }),
        ]);
        remote = await head();
      }
      if (!matches(remote))
        throw new Error(
          "S3 transcript verification failed; no notification was sent",
        );
      await verifyPublicTranscript(deps.fetch, media.transcriptUrl, body);
    };
    await publishTranscript(full, fullTranscriptBody, event.transcripts.final);
    if (short.asset.sha256 !== full.asset.sha256) {
      const shortsMeta = event.transcripts.youtubeShorts;
      if (!shortsMeta) throw new Error("Missing Shorts transcript metadata");
      await publishTranscript(short, shortsTranscriptBody, shortsMeta);
    }
    receipt.publicVerified = true;
    await save(receiptPath, receipt);
    if (options.uploadOnly) return { status: "uploaded", ...result };
    // Retry transient failures with backoff; the stable event id makes repeats idempotent.
    const delays = [1000, 2000, 4000, 8000];
    for (let attempt = 0; ; attempt++) {
      let response: Response | undefined;
      try {
        response = await deps.fetch(source.href, {
          method: "POST",
          headers: { "content-type": "application/json", "x-api-key": key },
          body: JSON.stringify(event),
          redirect: "error",
          signal: AbortSignal.timeout(8000),
        });
        await response.body?.cancel().catch(() => undefined);
      } catch {
        response = undefined;
      }
      if (response?.ok) break;
      const retryable =
        !response ||
        [408, 425, 429].includes(response.status) ||
        response.status >= 500;
      if (!retryable || attempt >= delays.length)
        throw new Error(
          response
            ? `Hookdeck returned ${response.status}; the public video is verified but no acceptance is recorded`
            : "Hookdeck acceptance is unknown; rerun explicitly with the same event ID (the receiver must deduplicate)",
        );
      await deps.sleep(delays[attempt] ?? 8000);
    }
    receipt.webhookAccepted = true;
    await save(receiptPath, receipt);
    return { status: "webhook accepted", ...result };
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
}

/** CLI preview is read-only; --send explicitly permits video upload and notification. */
export async function main(args = process.argv.slice(2)) {
  const usage =
    "Usage: handoff <finished.mp4> --config <local.json> [--test] [--send] [--batch-id <id> --batch-index <n> --batch-total <n>]";
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      config: { type: "string" },
      send: { type: "boolean" },
      test: { type: "boolean" },
      "batch-id": { type: "string" },
      "batch-index": { type: "string" },
      "batch-total": { type: "string" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(
      `${usage}\nDefault: local cut/transcript preview, without encoding. --send prepares a first-179-second Shorts variant, uploads both MP4s and their transcript.json files, verifies public links and sends one event to Hookdeck; acceptance is not publication.\n--batch-* places the clip in an ordered batch (index is 1-based); send clips in order and wait for each to succeed.\n--test marks the event TEST ONLY: verify receipt, public links and transcripts; do not schedule or publish. It still requires --send for delivery.`,
    );
    return;
  }
  if (positionals.length !== 1 || !positionals[0] || !values.config)
    throw new Error(usage);
  const cwd = process.env.INIT_CWD ?? process.cwd();
  const batchFlags = [
    values["batch-id"],
    values["batch-index"],
    values["batch-total"],
  ];
  if (
    batchFlags.some((flag) => flag !== undefined) &&
    batchFlags.includes(undefined)
  )
    throw new Error("--batch-id, --batch-index and --batch-total go together");
  const batch =
    values["batch-id"] === undefined
      ? undefined
      : parseBatch({
          id: values["batch-id"],
          index: /^\d+$/.test(values["batch-index"] ?? "")
            ? Number(values["batch-index"])
            : null,
          total: /^\d+$/.test(values["batch-total"] ?? "")
            ? Number(values["batch-total"])
            : null,
        });
  const result = await handoff(
    resolve(cwd, positionals[0]),
    JSON.parse(await readFile(resolve(cwd, values.config), "utf8")),
    { send: values.send, test: values.test, batch },
  );
  console.log(JSON.stringify(result, null, 2));
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error: unknown) => {
    console.error(
      error instanceof Error ? error.message : "Video handoff failed",
    );
    process.exitCode = 1;
  });
}
