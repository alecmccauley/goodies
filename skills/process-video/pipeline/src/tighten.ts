import { appendFileSync, existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { fps } from "./core.js";
import { probeClip, videoFrameCount } from "./media.js";
import { planSpeechEdit, retimeWords } from "./speech-edit.js";
import { cutSpeechVideo } from "./speech-render.js";
import { parseWords } from "./transcribe.js";

type PrivacyFinding = {
  reason: string;
  startSeconds: number;
  endSeconds: number;
};

/** Cut an already captioned and blurred render using its saved speech timings. */
export async function tightenRenderedVideo(
  input: string,
  dir: string,
  options: Parameters<typeof planSpeechEdit>[3] = {},
) {
  input = resolve(input);
  dir = resolve(dir);
  const extension = extname(input);
  if (![".mov", ".mp4"].includes(extension.toLowerCase()))
    throw new Error(
      "Expected a finished MOV or MP4 with its pipeline JSON report",
    );
  const name = basename(input, extension);
  const sourceReport = join(dirname(input), `${name}.json`);
  const baseline = JSON.parse(await readFile(sourceReport, "utf8"));
  if (typeof baseline.output !== "string" || resolve(baseline.output) !== input)
    throw new Error("The render report belongs to a different output video");
  const words = parseWords(baseline.words);
  if (
    !Number.isFinite(baseline.trim?.start) ||
    !Number.isFinite(baseline.trim?.end) ||
    baseline.trim.start < 0 ||
    baseline.trim.end <= baseline.trim.start
  )
    throw new Error("Invalid source render timeline");
  const { video, metadata } = await probeClip(input);
  if (metadata.vfrOrNon30)
    throw new Error("Speech editing requires a finished 30 fps render");
  const inputFrames = videoFrameCount(video);
  if (
    Math.round((baseline.trim.end - baseline.trim.start) * fps) !== inputFrames
  )
    throw new Error("The render report does not match the video duration");
  if (
    !["findings", "no findings", "not scanned"].includes(
      baseline.privacy?.status,
    ) ||
    !Array.isArray(baseline.privacy.findings) ||
    !baseline.privacy.findings.every(
      (finding: PrivacyFinding) =>
        finding &&
        typeof finding.reason === "string" &&
        Number.isFinite(finding.startSeconds) &&
        Number.isFinite(finding.endSeconds) &&
        finding.startSeconds >= 0 &&
        finding.endSeconds > finding.startSeconds &&
        finding.endSeconds <= inputFrames / fps + 1e-8,
    )
  )
    throw new Error("Expected a valid privacy report for the source render");
  const first = Math.round(baseline.trim.start * fps);
  const plan = planSpeechEdit(words, first, inputFrames, options);
  const editedWords = retimeWords(words, plan, first);
  const outputName = `${name} - snappy`;
  const output = join(dir, `${outputName}.mp4`);
  const report = join(dir, `${outputName}.json`);
  const work = join(dir, `${outputName}.work`);
  if (existsSync(output) || existsSync(report) || existsSync(work))
    throw new Error("Output already exists; choose a new output directory");
  await mkdir(dir, { recursive: true, mode: 0o700 });
  await mkdir(work, { mode: 0o700 });
  await writeFile(join(work, "edit-plan.json"), `${JSON.stringify(plan)}\n`, {
    flag: "wx",
    mode: 0o600,
  });
  const started = performance.now();
  const log = (stage: string, detail: Record<string, string | number> = {}) => {
    const event = {
      at: new Date().toISOString(),
      stage,
      elapsedSeconds: (performance.now() - started) / 1000,
      ...detail,
    };
    appendFileSync(join(work, "progress.jsonl"), `${JSON.stringify(event)}\n`, {
      mode: 0o600,
    });
    console.error(JSON.stringify(event));
  };
  log("speech-editing", {
    inputSeconds: inputFrames / fps,
    outputSeconds: plan.outputFrames / fps,
    segments: plan.segments.length,
  });
  try {
    let previous = -10;
    await cutSpeechVideo(input, output, plan, (fraction) => {
      const percent = Math.floor(fraction * 100);
      if (percent >= previous + 10 || (percent === 100 && previous !== 100)) {
        log("speech-editing", { percent });
        previous = percent;
      }
    });
    const result = await probeClip(output);
    if (videoFrameCount(result.video) !== plan.outputFrames)
      throw new Error(
        "Edited video frame count does not match the speech plan",
      );
    const findings: PrivacyFinding[] = [];
    for (const finding of (baseline.privacy?.findings ??
      []) as PrivacyFinding[]) {
      for (const segment of plan.segments) {
        const start = Math.max(
          Math.round(finding.startSeconds * fps),
          segment.startFrame,
        );
        const end = Math.min(
          Math.round(finding.endSeconds * fps),
          segment.endFrame,
        );
        if (start < end)
          findings.push({
            reason: finding.reason,
            startSeconds:
              (segment.outputStartFrame + start - segment.startFrame) / fps,
            endSeconds:
              (segment.outputStartFrame + end - segment.startFrame) / fps,
          });
      }
    }
    const data = {
      input: baseline.input,
      sourceOutput: input,
      sourceReport,
      metadata: baseline.metadata,
      normalization: { fps, frameCount: plan.outputFrames },
      trim: {
        start: 0,
        end: plan.outputFrames / fps,
        flagged: plan.flagged,
        reason: plan.reason ?? "Speech-based edit",
      },
      words: editedWords,
      vocabulary: baseline.vocabulary,
      edit: plan,
      editSeconds: (performance.now() - started) / 1000,
      privacy: {
        status:
          baseline.privacy?.status === "not scanned"
            ? "not scanned"
            : findings.length
              ? "findings"
              : "no findings",
        reason: baseline.privacy?.reason,
        llm: baseline.privacy.llm,
        sourceReport,
        findings,
      },
      output,
      work,
    };
    await writeFile(report, `${JSON.stringify(data, null, 2)}\n`, {
      flag: "wx",
      mode: 0o600,
    });
    log("complete", {
      output,
      inputSeconds: inputFrames / fps,
      outputSeconds: plan.outputFrames / fps,
      removedSeconds: plan.removedFrames / fps,
    });
    return { output, report, plan };
  } catch (error) {
    log("failed");
    throw error;
  }
}

/** Produce a second, shorter version without repeating transcription or OCR. */
export async function main(args = process.argv.slice(2)) {
  const { positionals, values } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      out: { type: "string" },
      "pause-threshold": { type: "string" },
      "padding-before": { type: "string" },
      "padding-after": { type: "string" },
    },
  });
  const [source] = positionals;
  if (positionals.length !== 1 || !source || !values.out)
    throw new Error(
      "Usage: tighten <finished.mov> --out <dir> [--pause-threshold <seconds>] [--padding-before <seconds>] [--padding-after <seconds>]",
    );
  const cwd = process.env.INIT_CWD ?? process.cwd();
  const result = await tightenRenderedVideo(
    resolve(cwd, source),
    resolve(cwd, values.out),
    {
      ...(values["pause-threshold"] !== undefined
        ? { pauseThreshold: Number(values["pause-threshold"]) }
        : {}),
      ...(values["padding-before"] !== undefined
        ? { prePadding: Number(values["padding-before"]) }
        : {}),
      ...(values["padding-after"] !== undefined
        ? { postPadding: Number(values["padding-after"]) }
        : {}),
    },
  );
  console.log(result.output);
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  main().catch((error: unknown) => {
    console.error(
      error instanceof Error ? error.message : "Speech editing failed",
    );
    process.exitCode = 1;
  });
}
