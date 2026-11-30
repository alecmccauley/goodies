import { spawn } from "node:child_process";
import { closeSync, fsyncSync, openSync, writeSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { fps } from "./core.js";
import type { SpeechEditPlan } from "./speech-edit.js";

type CutPlan = Pick<
  SpeechEditPlan,
  "segments" | "inputFrames" | "outputFrames"
>;
const sampleRate = 48_000;
const samplesPerFrame = sampleRate / fps;

/** Keep matching video frames and exact audio samples on the 30 fps timeline. */
export function speechFilters(plan: CutPlan, fadeEdges = false): string {
  let previousEnd = 0;
  let outputFrames = 0;
  if (!Number.isSafeInteger(plan.inputFrames) || plan.inputFrames < 1)
    throw new Error("Invalid speech cut input frame count");
  const terms = plan.segments.map(
    ({ startFrame, endFrame, outputStartFrame }) => {
      if (
        !Number.isSafeInteger(startFrame) ||
        !Number.isSafeInteger(endFrame) ||
        startFrame < previousEnd ||
        endFrame <= startFrame ||
        endFrame > plan.inputFrames ||
        outputStartFrame !== outputFrames
      )
        throw new Error("Invalid speech cut segments");
      previousEnd = endFrame;
      outputFrames += endFrame - startFrame;
      return `between(n,${startFrame},${endFrame - 1})`;
    },
  );
  if (!terms.length || outputFrames !== plan.outputFrames)
    throw new Error("Invalid speech cut output frame count");
  // A flat sum over hundreds of pauses exceeds FFmpeg's parser depth limit.
  const balance = (items: string[]): string => {
    if (items.length === 1) return items[0] ?? "0";
    const middle = Math.floor(items.length / 2);
    return `(${balance(items.slice(0, middle))}+${balance(items.slice(middle))})`;
  };
  const selection = balance(terms);
  const samples = plan.inputFrames * samplesPerFrame;
  const fades = fadeEdges
    ? plan.segments
        .map(({ startFrame, endFrame, outputStartFrame }) => {
          const length = (endFrame - startFrame) * samplesPerFrame;
          const start = outputStartFrame * samplesPerFrame;
          const duration = Math.min(240, Math.floor(length / 2));
          // Enable only the matching edge chunk. Otherwise afade would silence
          // the other segments before its fade-in or after its fade-out.
          return (
            `,afade=t=in:ss=${start}:ns=${duration}:enable='eq(n,${outputStartFrame})'` +
            `,afade=t=out:ss=${start + length - duration}:ns=${duration}` +
            `:enable='eq(n,${outputStartFrame + endFrame - startFrame - 1})'`
          );
        })
        .join("")
    : "";
  return (
    `[0:v:0]trim=end_frame=${plan.inputFrames},select='${selection}',setpts=N/(${fps}*TB)[v];` +
    // Rechunk decoded audio before selecting. Selecting AAC packets directly
    // would lose/add samples at every cut and accumulate A/V drift.
    `[0:a:0]aresample=${sampleRate}:first_pts=0,apad=whole_len=${samples},` +
    `atrim=end_sample=${samples},asetnsamples=n=${samplesPerFrame}:p=0,` +
    `aselect='${selection}',asetpts=N/SR/TB${fades}[a]`
  );
}

/** Cut an existing rendered clip once, preserving its captions and blur pixels.
 * Requires a zero-based constant-30fps input. Keep private logs and partial media
 * on failure; callers own input validation and output-directory permissions.
 */
export async function cutSpeechVideo(
  input: string,
  output: string,
  plan: CutPlan,
  onProgress?: (progress: number) => void,
): Promise<void> {
  const filters = speechFilters(plan, true);
  const filterPath = `${output}.filters.txt`;
  const logPath = `${output}.ffmpeg.log`;
  const progressPath = `${output}.progress.log`;
  const descriptors: number[] = [];
  try {
    // Reserve the new output privately before FFmpeg opens it for writing.
    closeSync(openSync(output, "wx", 0o600));
    await writeFile(filterPath, filters, { mode: 0o600, flag: "wx" });
    const log = openSync(logPath, "wx", 0o600);
    descriptors.push(log);
    const progressLog = openSync(progressPath, "wx", 0o600);
    descriptors.push(progressLog);
    const encoder =
      process.platform === "darwin"
        ? ["-c:v", "h264_videotoolbox", "-allow_sw", "0", "-b:v", "8M"]
        : ["-c:v", "libx264", "-preset", "fast", "-crf", "18"];
    const child = spawn(
      "ffmpeg",
      [
        "-hide_banner",
        "-nostdin",
        "-nostats",
        "-y",
        "-i",
        input,
        "-filter_complex",
        filters,
        "-map",
        "[v]",
        "-map",
        "[a]",
        // setpts fixes timestamps; declare the rate too so libx264 assigns a
        // duration to the last frame instead of ending the track at its PTS.
        "-r",
        String(fps),
        "-fps_mode",
        "cfr",
        ...encoder,
        "-pix_fmt",
        "yuv420p",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-movflags",
        "+faststart",
        "-progress",
        "pipe:1",
        output,
      ],
      { stdio: ["ignore", "pipe", log] },
    );
    let failure: Error | undefined;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    let pending = "";
    const stop = (error: Error) => {
      if (failure) return;
      failure = error;
      child.kill("SIGTERM");
      killTimer = setTimeout(() => child.kill("SIGKILL"), 2000);
      killTimer.unref();
    };
    child.stdout?.on("data", (data: Buffer) => {
      if (failure) return;
      try {
        writeSync(progressLog, data);
        fsyncSync(progressLog);
        pending += data.toString();
        const lines = pending.split("\n");
        pending = lines.pop() ?? "";
        for (const line of lines) {
          if (!line.startsWith("out_time_us=")) continue;
          const seconds = Number(line.slice("out_time_us=".length)) / 1e6;
          if (Number.isFinite(seconds))
            onProgress?.(
              Math.max(0, Math.min(0.999, (seconds * fps) / plan.outputFrames)),
            );
        }
      } catch {
        stop(new Error(`Speech cut progress failed; see ${logPath}`));
      }
    });
    child.stdout?.on("error", () =>
      stop(new Error("Speech cut progress stream failed")),
    );
    child.on("error", () => {
      failure = new Error(`Could not start FFmpeg; see ${logPath}`);
    });
    await new Promise<void>((resolve, reject) => {
      child.on("close", (code, signal) => {
        if (killTimer) clearTimeout(killTimer);
        if (failure) reject(failure);
        else if (code !== 0)
          reject(
            new Error(`Speech cut failed (${signal ?? code}); see ${logPath}`),
          );
        else resolve();
      });
    });
    fsyncSync(log);
    onProgress?.(1);
  } finally {
    for (const descriptor of descriptors) closeSync(descriptor);
  }
}
