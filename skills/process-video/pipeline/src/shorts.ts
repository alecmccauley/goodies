import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  createReadStream,
  fsyncSync,
  openSync,
  writeSync,
} from "node:fs";
import {
  chmod,
  lstat,
  mkdir,
  open,
  readFile,
  rename,
  rm,
} from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import { run } from "./media.js";

export const MAX_SHORTS_SECONDS = 179;
const fps = 30;
const frames = MAX_SHORTS_SECONDS * fps;
const samples = MAX_SHORTS_SECONDS * 48_000;
const recipe = "first-5370-frames-h264-8m-aac-128k-v1";

export type ShortsSource = {
  durationSeconds: number;
  sourceSha256: string;
  /** Longest track/container duration; AAC can outlast the final video frame. */
  playbackDurationSeconds?: number;
};
export type ShortsPlan = ShortsSource & {
  input: string;
  path: string;
  frameCount: number;
  reusesInput: boolean;
  recipe: string;
};

/** Pure preview: no files, probes, directories or encoders are touched. */
export function inspectShorts(input: string, source: ShortsSource): ShortsPlan {
  const playbackDuration =
    source.playbackDurationSeconds ?? source.durationSeconds;
  if (
    extname(input).toLowerCase() !== ".mp4" ||
    !Number.isFinite(source.durationSeconds) ||
    source.durationSeconds <= 0 ||
    !Number.isFinite(playbackDuration) ||
    playbackDuration <= 0 ||
    Math.round(source.durationSeconds * fps) < 1 ||
    !/^[a-f0-9]{64}$/.test(source.sourceSha256)
  )
    throw new Error("Shorts requires a finished MP4, duration and SHA-256");
  const inputPath = resolve(input);
  const reusesInput =
    Math.max(source.durationSeconds, playbackDuration) <= MAX_SHORTS_SECONDS;
  return {
    input: inputPath,
    path: reusesInput
      ? inputPath
      : join(
          `${inputPath}.handoff`,
          "shorts",
          source.sourceSha256,
          recipe,
          "video.mp4",
        ),
    sourceSha256: source.sourceSha256,
    playbackDurationSeconds: reusesInput
      ? Math.max(source.durationSeconds, playbackDuration)
      : MAX_SHORTS_SECONDS,
    durationSeconds: reusesInput ? source.durationSeconds : MAX_SHORTS_SECONDS,
    frameCount: reusesInput ? Math.round(source.durationSeconds * fps) : frames,
    reusesInput,
    recipe,
  };
}

type Stream = {
  codec_type: string;
  codec_name: string;
  width: number;
  height: number;
  channels: number;
  duration: string;
  start_time: string;
  nb_frames: string;
  avg_frame_rate: string;
  r_frame_rate: string;
  sample_rate: string;
};
type Probe = { streams: Stream[]; format: { duration: string } };

async function probe(path: string) {
  const { stdout } = await run("ffprobe", [
    "-v",
    "error",
    "-show_streams",
    "-show_format",
    "-of",
    "json",
    path,
  ]);
  const data = JSON.parse(stdout) as Probe;
  const video = data.streams.find((stream) => stream.codec_type === "video");
  const audio = data.streams.find((stream) => stream.codec_type === "audio");
  if (!video || !audio)
    throw new Error("Shorts requires video and audio tracks");
  const is30 = (value: string) => {
    const [n, d] = value.split("/").map(Number);
    return n !== undefined && d !== undefined && n / d === fps;
  };
  if (!is30(video.avg_frame_rate) || !is30(video.r_frame_rate))
    throw new Error("Shorts requires a finished constant-30fps video");
  return { video, audio, duration: Number(data.format.duration) };
}

async function digest(path: string) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

async function writePrivate(path: string, value: unknown) {
  const file = await open(path, "wx", 0o600);
  try {
    await file.writeFile(`${JSON.stringify(value, null, 2)}\n`);
    await file.sync();
  } finally {
    await file.close();
  }
}

/** FFmpeg output goes straight to private durable files, without a run deadline. */
async function ffmpeg(
  args: string[],
  logPath: string,
  onProgress?: (fraction: number) => void,
) {
  const log = openSync(logPath, "wx", 0o600);
  let progress: number | undefined;
  try {
    progress = openSync(`${logPath}.progress`, "wx", 0o600);
    const progressLog = progress;
    const child = spawn(
      "ffmpeg",
      ["-hide_banner", "-nostdin", "-nostats", "-progress", "pipe:1", ...args],
      { stdio: ["ignore", "pipe", log] },
    );
    let failure: Error | undefined;
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    let pending = "";
    const stop = () => {
      if (failure) return;
      failure = new Error(`Shorts progress failed; see ${logPath}`);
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
        if (pending.length > 4096) throw new Error("Invalid progress line");
        for (const line of lines) {
          if (!line.startsWith("out_time_us=")) continue;
          const fraction = Number(line.slice(12)) / 1e6 / MAX_SHORTS_SECONDS;
          if (Number.isFinite(fraction))
            onProgress?.(Math.max(0, Math.min(0.99, fraction)));
        }
      } catch {
        stop();
      }
    });
    child.stdout?.on("error", stop);
    child.on("error", () => {
      failure = new Error(`Could not start FFmpeg; see ${logPath}`);
    });
    await new Promise<void>((done, reject) => {
      child.on("close", (code, signal) => {
        if (killTimer) clearTimeout(killTimer);
        if (failure) reject(failure);
        else if (code !== 0)
          reject(
            new Error(
              `Shorts FFmpeg failed (${signal ?? code}); see ${logPath}`,
            ),
          );
        else done();
      });
    });
    fsyncSync(log);
  } finally {
    closeSync(log);
    if (progress !== undefined) closeSync(progress);
  }
}

type Dimensions = { width: number; height: number; channels: number };
async function verifyOutput(path: string, dimensions: Dimensions) {
  const { video, audio, duration } = await probe(path);
  const closeToLimit = (value: number) =>
    Number.isFinite(value) && Math.abs(value - MAX_SHORTS_SECONDS) <= 0.001;
  if (
    video.codec_name !== "h264" ||
    audio.codec_name !== "aac" ||
    video.width !== dimensions.width ||
    video.height !== dimensions.height ||
    audio.channels !== dimensions.channels ||
    Number(audio.sample_rate) !== 48_000 ||
    Number(video.nb_frames) !== frames ||
    !closeToLimit(Number(video.duration)) ||
    !closeToLimit(Number(audio.duration)) ||
    !closeToLimit(duration) ||
    Math.abs(Number(video.start_time)) > 0.001
  )
    throw new Error("Shorts output does not match the exact 179-second cut");
}

async function cached(plan: ShortsPlan) {
  const directory = dirname(plan.path);
  try {
    await lstat(directory);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
  const receipt = JSON.parse(
    await readFile(join(directory, "verified.json"), "utf8"),
  );
  if (
    receipt.recipe !== recipe ||
    receipt.sourceSha256 !== plan.sourceSha256 ||
    !/^[a-f0-9]{64}$/.test(receipt.outputSha256) ||
    !(await lstat(plan.path)).isFile() ||
    (await digest(plan.path)) !== receipt.outputSha256
  )
    throw new Error(
      "Shorts cache failed verification; existing files were preserved",
    );
  await verifyOutput(plan.path, receipt);
  return true;
}

/** Cut baked pixels/audio once; publish only a decoded, verified cache atomically. */
export async function prepareShorts(
  input: string,
  source: ShortsSource,
  onProgress?: (fraction: number) => void,
): Promise<ShortsPlan> {
  const plan = inspectShorts(input, source);
  if (plan.reusesInput || (await cached(plan))) return plan;
  const before = await lstat(plan.input);
  if (!before.isFile() || (await digest(plan.input)) !== source.sourceSha256)
    throw new Error("The source video changed before preparing Shorts");
  const { video, audio } = await probe(plan.input);
  if (
    Number(video.nb_frames) < frames ||
    Math.abs(Number(video.duration) - source.durationSeconds) > 1 / fps
  )
    throw new Error("The source duration does not match the Shorts plan");
  const dimensions = {
    width: video.width,
    height: video.height,
    channels: audio.channels,
  };
  const directory = dirname(plan.path);
  const parent = dirname(directory);
  await mkdir(parent, { recursive: true, mode: 0o700 });
  for (const path of [parent, dirname(parent), dirname(dirname(parent))])
    await chmod(path, 0o700);
  const lock = `${directory}.lock`;
  try {
    await mkdir(lock, { mode: 0o700 });
  } catch {
    throw new Error(
      "Shorts preparation is already running; a stopped process may leave its lock for manual removal",
    );
  }
  try {
    if (await cached(plan)) return plan;
    const attempt = join(parent, `attempt-${randomUUID()}`);
    await mkdir(attempt, { mode: 0o700 });
    const output = join(attempt, "video.mp4");
    closeSync(openSync(output, "wx", 0o600));
    const encoder =
      process.platform === "darwin"
        ? ["-c:v", "h264_videotoolbox", "-allow_sw", "0", "-b:v", "8M"]
        : ["-c:v", "libx264", "-preset", "fast", "-b:v", "8M"];
    await ffmpeg(
      [
        "-y",
        "-i",
        plan.input,
        "-map",
        "0:v:0",
        "-map",
        "0:a:0",
        "-vf",
        `trim=end_frame=${frames},setpts=N/(${fps}*TB)`,
        "-af",
        `aresample=48000:first_pts=0,apad=whole_len=${samples},atrim=end_sample=${samples},asetpts=N/SR/TB`,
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
        "128k",
        // Bound the muxed audio track too: AAC frame padding must not extend 2:59.
        "-t",
        String(MAX_SHORTS_SECONDS),
        "-movflags",
        "+faststart",
        output,
      ],
      join(attempt, "encode.log"),
      onProgress,
    );
    await verifyOutput(output, dimensions);
    await ffmpeg(
      [
        "-v",
        "error",
        "-xerror",
        "-i",
        output,
        "-map",
        "0:v:0",
        "-map",
        "0:a:0",
        "-f",
        "null",
        "-",
      ],
      join(attempt, "decode.log"),
    );
    const after = await lstat(plan.input);
    if (
      before.size !== after.size ||
      before.mtimeMs !== after.mtimeMs ||
      before.ino !== after.ino
    )
      throw new Error("The source video changed while preparing Shorts");
    await writePrivate(join(attempt, "verified.json"), {
      recipe,
      sourceSha256: source.sourceSha256,
      outputSha256: await digest(output),
      ...dimensions,
      frames,
      durationSeconds: MAX_SHORTS_SECONDS,
    });
    await rename(attempt, directory);
    onProgress?.(1);
    return plan;
  } finally {
    await rm(lock, { recursive: true, force: true });
  }
}
