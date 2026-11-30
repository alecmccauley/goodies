import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fps, height, width } from "./core.js";

export const run = promisify(execFile);

type Stream = {
  codec_type: string;
  width: number;
  height: number;
  avg_frame_rate?: string;
  r_frame_rate?: string;
  nb_frames?: string;
  duration?: string;
  side_data_list?: { rotation?: number }[];
};

/** Validate ffprobe metadata before any transcription or rendering. */
export function parseProbe(raw: string) {
  const data = JSON.parse(raw) as {
    streams: Stream[];
    format: { duration: string };
  };
  const video = data.streams.find(({ codec_type }) => codec_type === "video");
  if (!video) throw new Error("Expected a video track");
  if (
    video.width !== width ||
    video.height !== height ||
    video.side_data_list?.some(({ rotation }) => rotation)
  ) {
    throw new Error("Expected a 1080x1920 video without rotation metadata");
  }
  const avgFrameRate = video.avg_frame_rate ?? null;
  const rFrameRate = video.r_frame_rate ?? null;
  const duration = Number(video.duration ?? data.format.duration);
  if (!Number.isFinite(duration) || duration <= 0)
    throw new Error("Expected a valid video duration");
  if (!data.streams.some(({ codec_type }) => codec_type === "audio"))
    throw new Error("Expected an audio track");
  return {
    video,
    metadata: {
      width,
      height,
      duration,
      avgFrameRate,
      rFrameRate,
      vfrOrNon30: !is30Fps(avgFrameRate) || !is30Fps(rFrameRate),
    },
  };
}

function is30Fps(rate: string | null) {
  const [numerator, denominator] = rate?.split("/") ?? [];
  return Number(numerator) / Number(denominator) === fps;
}

/** Probe the video and audio streams of a local clip. */
export async function probeClip(path: string) {
  const { stdout } = await run("ffprobe", [
    "-v",
    "error",
    "-show_streams",
    "-show_format",
    "-of",
    "json",
    path,
  ]);
  return parseProbe(stdout);
}

/** Use the normalized video's frame count, independently of audio length. */
export function videoFrameCount(video: Pick<Stream, "nb_frames" | "duration">) {
  const count = Number(video.nb_frames);
  if (Number.isSafeInteger(count) && count > 0) return count;
  const frames = Math.round(Number(video.duration) * fps);
  if (!Number.isSafeInteger(frames) || frames < 1)
    throw new Error("Could not determine normalized video stream length");
  return frames;
}

/** Align the first video and audio tracks to the 30 fps render timeline. */
export async function normalizeClip(input: string, output: string) {
  const { stderr } = await run("ffmpeg", [
    "-hide_banner",
    "-nostats",
    "-i",
    input,
    "-map",
    "0:v:0",
    "-map",
    "0:a:0",
    "-vf",
    `vfrdet,fps=${fps}:start_time=0,setsar=1`,
    "-fps_mode",
    "cfr",
    "-c:v",
    "libx264",
    "-crf",
    "12",
    "-preset",
    "ultrafast",
    "-pix_fmt",
    "yuv420p",
    "-threads",
    "2",
    "-af",
    "aresample=async=1:first_pts=0,apad",
    "-c:a",
    "pcm_s16le",
    "-shortest",
    output,
  ]);
  return Number(stderr.match(/VFR:[\d.]+ \((\d+)\//)?.[1]) > 0;
}
