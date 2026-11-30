import { access, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { fps } from "./core.js";
import { run } from "./media.js";
import { type OcrProgress, runOcrProcess } from "./ocr-process.js";
import { safeErrorDetail } from "./openai-error.js";
import { detect, type Sample, track } from "./privacy.js";

const project = fileURLToPath(new URL("../ocr/", import.meta.url));

function ocrEngine() {
  const engine =
    process.env.VIDEO_OCR_ENGINE ??
    (process.platform === "darwin" ? "vision" : "paddle");
  if (engine !== "vision" && engine !== "paddle")
    throw new Error("VIDEO_OCR_ENGINE must be vision or paddle");
  if (engine === "vision" && process.platform !== "darwin")
    throw new Error("Vision OCR requires macOS");
  return engine;
}

/** Build an FFmpeg select expression for sorted source frame numbers. */
export function frameSelection(frames: number[]) {
  // Compact adjacent frame numbers into ranges so the expression stays small.
  const ranges: [number, number][] = [];
  for (const frame of frames) {
    const last = ranges.at(-1);
    if (last && frame === last[1] + 1) last[1] = frame;
    else ranges.push([frame, frame]);
  }
  const terms = ranges.map(([a, b]) =>
    a === b ? `eq(n,${a})` : `between(n,${a},${b})`,
  );
  // A flat sum of hundreds of ranges exceeds FFmpeg's expression parser depth.
  // Balance the expression without changing the selected source frame IDs.
  function joinTerms(start: number, end: number): string {
    if (end - start <= 1) return terms[start] ?? "0";
    const middle = Math.floor((start + end) / 2);
    return `(${joinTerms(start, middle)}+${joinTerms(middle, end)})`;
  }
  return joinTerms(0, terms.length);
}

async function ocr(
  input: string,
  dir: string,
  frames: number[],
  recordsDir = dir,
  onProgress?: (event: OcrProgress) => void,
) {
  const engine = ocrEngine();
  await mkdir(dir, { mode: 0o700 });
  if (recordsDir !== dir) await mkdir(recordsDir, { mode: 0o700 });
  await run("ffmpeg", [
    "-v",
    "error",
    "-i",
    input,
    "-vf",
    `select='${frameSelection(frames)}'`,
    "-fps_mode",
    "passthrough",
    "-threads",
    "1",
    "-q:v",
    "2",
    "-start_number",
    "0",
    join(dir, "%d.jpg"),
  ]);
  const manifest = join(dir, "frames.json");
  await writeFile(
    manifest,
    JSON.stringify(
      frames.map((frame, i) => ({ frame, path: join(dir, `${i}.jpg`) })),
    ),
  );
  const results = join(recordsDir, "results.jsonl");
  const argumentsForScan = [
    manifest,
    "--results",
    results,
    "--progress",
    join(recordsDir, "progress.jsonl"),
  ];
  return runOcrProcess(
    engine === "vision" ? "swift" : "uv",
    engine === "vision"
      ? [join(project, "scan.swift"), ...argumentsForScan]
      : [
          "run",
          "--project",
          project,
          "--locked",
          "python",
          join(project, "scan.py"),
          ...argumentsForScan,
        ],
    results,
    frames,
    onProgress,
  );
}

function lowConfidence(samples: Sample[]) {
  const rows = samples.flatMap(({ rows }) => rows);
  const low = rows.filter(({ score }) => score < 0.7);
  return (
    low.length > 0 &&
    (low.length * 4 >= rows.length || low.some(({ text }) => detect(text)))
  );
}

export async function scanClip(
  input: string,
  scratch: string,
  first: number,
  frames: number,
  readFrames = ocr,
  options: {
    recordsDir?: string;
    onProgress?: (pass: "coarse", event: OcrProgress) => void;
    onReview?: (samples: Sample[]) => Promise<Set<string>>;
  } = {},
) {
  const started = performance.now();
  const last = first + frames - 1;
  const keys: number[] = [];
  for (let frame = first; frame < last; frame += fps / 2) keys.push(frame);
  keys.push(last);
  let coarse: Sample[];
  try {
    coarse = await readFrames(
      input,
      join(scratch, "coarse"),
      keys,
      options.recordsDir ? join(options.recordsDir, "coarse") : undefined,
      (event) => options.onProgress?.("coarse", event),
    );
  } catch (error) {
    const stderr =
      error instanceof Error && "stderr" in error ? error.stderr : undefined;
    const message =
      typeof stderr === "string" && stderr.trim()
        ? stderr
        : error instanceof Error
          ? error.message
          : "";
    const cause = safeErrorDetail(
      message.trim().split(/\r?\n/, 1)[0],
      process.env.OPENAI_API_KEY,
    );
    console.error(`OCR pass failed${cause ? `: ${cause}` : ""}`);
    return {
      findings: [],
      reason: "OCR pass failed",
      llm: "skipped" as const,
      ocrSeconds: (performance.now() - started) / 1000,
    };
  }
  const ocrSeconds = (performance.now() - started) / 1000;
  if (options.recordsDir) {
    await writeFile(
      join(options.recordsDir, "coarse", "metadata.json"),
      `${JSON.stringify(
        {
          samplingFps: 2,
          engine: ocrEngine(),
          firstFrame: first,
          lastFrame: last,
          sourceFrames: frames,
          sampledFrames: keys.length,
          ocrSeconds,
        },
        null,
        2,
      )}\n`,
      { flag: "wx", mode: 0o600 },
    );
  }
  // Selection may wait for the user indefinitely. Its errors must abort rather
  // than being treated as OCR failures that would allow rendering to continue.
  const selected = (await options.onReview?.(coarse)) ?? new Set<string>();
  return {
    findings: track(coarse, first, last, selected),
    reason: lowConfidence(coarse) ? "low OCR confidence" : undefined,
    llm: "skipped" as const,
    ocrSeconds,
  };
}

export async function privacyPreviews(
  input: string,
  mov: string,
  dir: string,
  first: number,
  findings: ReturnType<typeof track>,
) {
  await mkdir(dir);
  const previews = [];
  for (const [i, { reason, start, end, preview }] of findings.entries()) {
    const before = `${i + 1}-before.jpg`;
    const after = `${i + 1}-after.jpg`;
    for (const [video, frame, name] of [
      [input, preview, before],
      [mov, preview - first, after],
    ] as const) {
      const path = join(dir, name);
      await run("ffmpeg", [
        "-v",
        "error",
        "-i",
        video,
        "-frames:v",
        "1",
        "-vf",
        `select='eq(n,${frame})',scale=540:-1`,
        "-threads",
        "1",
        "-update",
        "1",
        path,
      ]);
      await access(path);
    }
    previews.push({
      reason,
      startSeconds: (start - first) / fps,
      endSeconds: (end + 1 - first) / fps,
      thumbnailSeconds: (preview - first) / fps,
      before,
      after,
    });
  }
  return previews;
}
