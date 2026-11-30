#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import { existsSync, linkSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { requireNode26, requireTool } from "./runtime.mjs";

const usage = `Usage: pnpm video:prepare <recording> --out <prepared.mov>

Creates an unrotated 1080x1920, 30 fps MOV with stereo 48 kHz audio.
Fits the whole image inside the portrait canvas, with black bars when needed.
The source is preserved; an existing output is never overwritten.
SDR works with FFmpeg on macOS and Linux. Tagged HLG/PQ HDR requires macOS
VideoToolbox (recent FFmpeg with scale_vt) and is converted to BT.709 SDR.
Inspect the result before processing. This command does not transcribe or upload.`;

function probe(path) {
  const result = spawnSync(
    "ffprobe",
    ["-v", "error", "-show_streams", "-show_format", "-of", "json", path],
    { encoding: "utf8", maxBuffer: 8 * 1024 * 1024 },
  );
  if (result.error || result.status !== 0)
    throw new Error("Could not read video metadata with ffprobe.");
  return JSON.parse(result.stdout);
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { out: { type: "string" }, help: { type: "boolean", short: "h" } },
  });
  if (values.help) return console.log(usage);
  if (
    positionals.length !== 1 ||
    !values.out ||
    extname(values.out).toLowerCase() !== ".mov"
  )
    throw new Error(usage);
  requireNode26();
  const cwd = process.env.INIT_CWD ?? process.cwd();
  const input = resolve(cwd, positionals[0]);
  const output = resolve(cwd, values.out);
  if (!existsSync(input)) throw new Error("Input recording does not exist.");
  if (existsSync(output))
    throw new Error("Output already exists; choose a new output path.");
  requireTool("ffmpeg", ["-version"], process.env);
  requireTool("ffprobe", ["-version"], process.env);
  const source = probe(input);
  const video = source.streams.find((stream) => stream.codec_type === "video");
  if (!video || !source.streams.some((stream) => stream.codec_type === "audio"))
    throw new Error("Input must contain video and audio tracks.");
  if (
    ![video.width, video.height].every(
      (value) => Number.isSafeInteger(value) && value > 0,
    )
  )
    throw new Error("Input has invalid dimensions.");
  if (
    video.sample_aspect_ratio &&
    !["1:1", "0:1", "N/A"].includes(video.sample_aspect_ratio)
  )
    throw new Error(
      "Preparation currently requires square pixels; convert anamorphic video first.",
    );
  const rotation =
    ((Number(
      video.side_data_list?.find((data) => data.rotation !== undefined)
        ?.rotation ??
        video.tags?.rotate ??
        0,
    ) %
      360) +
      360) %
    360;
  if (![0, 90, 180, 270].includes(rotation))
    throw new Error(
      "Preparation supports only 0, 90, 180 or 270 degree rotation.",
    );
  const hdr = ["arib-std-b67", "smpte2084"].includes(video.color_transfer);
  const wideGamut = video.color_primaries === "bt2020";
  if (wideGamut && !hdr)
    throw new Error(
      "Unsupported wide-gamut transfer function. Convert this recording to BT.709 SDR first.",
    );
  if (hdr && process.platform !== "darwin")
    throw new Error(
      "HDR preparation requires macOS VideoToolbox. Convert to BT.709 SDR before using this command on Linux.",
    );
  const transpose =
    rotation === 270 ? "clock" : rotation === 90 ? "cclock" : null;
  const filters = [];
  const inputs = ["-noautorotate", "-display_rotation", "0"];
  if (hdr) {
    inputs.unshift(
      "-hwaccel",
      "videotoolbox",
      "-hwaccel_output_format",
      "videotoolbox_vld",
    );
    if (transpose) filters.push(`transpose_vt=dir=${transpose}`);
    if (rotation === 180)
      filters.push("transpose_vt=dir=clock", "transpose_vt=dir=clock");
    const rotated = rotation === 90 || rotation === 270;
    const width = rotated ? video.height : video.width;
    const height = rotated ? video.width : video.height;
    const scale = Math.min(1080 / width, 1920 / height);
    const fittedWidth = Math.max(2, Math.floor((width * scale) / 2) * 2);
    const fittedHeight = Math.max(2, Math.floor((height * scale) / 2) * 2);
    filters.push(
      `scale_vt=w=${fittedWidth}:h=${fittedHeight}:color_matrix=bt709:color_primaries=bt709:color_transfer=bt709`,
      "hwdownload",
      "format=p010le",
      "format=yuv420p",
    );
  } else {
    if (transpose) filters.push(`transpose=${transpose}`);
    if (rotation === 180) filters.push("hflip", "vflip");
    filters.push(
      "scale=1080:1920:force_original_aspect_ratio=decrease:force_divisible_by=2:out_color_matrix=bt709",
      "format=yuv420p",
    );
  }
  filters.push(
    "pad=1080:1920:(ow-iw)/2:(oh-ih)/2:black",
    "fps=30:start_time=0",
    "setsar=1",
    "setparams=range=limited:color_primaries=bt709:color_trc=bt709:colorspace=bt709",
    "sidedata=mode=delete:type=DISPLAYMATRIX",
  );
  const encoder =
    process.platform === "darwin"
      ? ["-c:v", "h264_videotoolbox", "-b:v", "16M"]
      : ["-c:v", "libx264", "-crf", "18", "-preset", "fast"];
  process.umask(0o077);
  mkdirSync(dirname(output), { recursive: true, mode: 0o700 });
  const scratch = mkdtempSync(join(dirname(output), ".video-prepare-"));
  const temporary = join(scratch, "prepared.mov");
  try {
    const result = spawnSync(
      "ffmpeg",
      [
        "-hide_banner",
        "-nostdin",
        "-n",
        ...inputs,
        "-i",
        input,
        "-map",
        "0:v:0",
        "-map",
        "0:a:0",
        "-vf",
        filters.join(","),
        ...encoder,
        "-pix_fmt",
        "yuv420p",
        "-color_primaries",
        "bt709",
        "-color_trc",
        "bt709",
        "-colorspace",
        "bt709",
        "-c:a",
        "pcm_s16le",
        "-ac",
        "2",
        "-ar",
        "48000",
        "-map_metadata",
        "-1",
        temporary,
      ],
      { stdio: "inherit" },
    );
    if (result.error || result.status !== 0)
      throw new Error(
        `FFmpeg preparation failed (exit ${result.status ?? "unknown"}). The original recording was not changed.`,
      );
    const checked = probe(temporary);
    const prepared = checked.streams.find(
      (stream) => stream.codec_type === "video",
    );
    if (
      !prepared ||
      prepared.width !== 1080 ||
      prepared.height !== 1920 ||
      prepared.avg_frame_rate !== "30/1" ||
      prepared.side_data_list?.some((data) => data.rotation)
    )
      throw new Error(
        "Prepared recording did not pass dimensions, frame-rate or rotation checks.",
      );
    // A hard link publishes atomically and fails if another process created the target.
    linkSync(temporary, output);
    console.log(output);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

try {
  main();
} catch (error) {
  console.error(
    error instanceof Error ? error.message : "Video preparation failed.",
  );
  process.exitCode = 1;
}
