import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";

// Exact PCM assertions require a compatible FFmpeg build.
// Set VIDEO_PIPELINE_SKIP_SPEECH_RENDER=1 only on unsupported CI builds.
const referenceFfmpeg = process.env.VIDEO_PIPELINE_SKIP_SPEECH_RENDER !== "1";

import { run } from "./media.js";
import { cutSpeechVideo, speechFilters } from "./speech-render.js";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true })));
});

const plan = {
  inputFrames: 90,
  outputFrames: 66,
  segments: [
    { startFrame: 0, endFrame: 10, outputStartFrame: 0 },
    { startFrame: 20, endFrame: 31, outputStartFrame: 10 },
    { startFrame: 45, endFrame: 90, outputStartFrame: 21 },
  ],
};

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "speech-render-"));
  dirs.push(dir);
  const source = join(dir, "source.nut");
  // Each video frame has a unique gray value; each audio sample is known.
  const video = Buffer.concat(
    Array.from({ length: 90 }, (_, frame) =>
      Buffer.alloc(128 * 128, frame + 40),
    ),
  );
  const audio = Buffer.alloc((90 * 1600 - 1000) * 2);
  for (let sample = 0; sample < audio.length / 2; sample++)
    audio.writeInt16LE((sample % 20001) - 10000, sample * 2);
  await writeFile(join(dir, "video.raw"), video);
  await writeFile(join(dir, "audio.raw"), audio);
  await run("ffmpeg", [
    "-v",
    "error",
    "-f",
    "rawvideo",
    "-pix_fmt",
    "gray",
    "-s",
    "128x128",
    "-r",
    "30",
    "-i",
    join(dir, "video.raw"),
    "-f",
    "s16le",
    "-ar",
    "48000",
    "-ac",
    "1",
    "-i",
    join(dir, "audio.raw"),
    "-c:v",
    "ffv1",
    "-c:a",
    "pcm_s16le",
    source,
  ]);
  return { dir, source, audio };
}

test.skipIf(!referenceFfmpeg)(
  "cuts exact video IDs and PCM samples, including padding a short audio tail",
  async () => {
    const { dir, source, audio } = await fixture();
    await run("ffmpeg", [
      "-v",
      "error",
      "-i",
      source,
      "-filter_complex",
      speechFilters(plan),
      "-map",
      "[v]",
      "-fps_mode",
      "passthrough",
      "-pix_fmt",
      "gray",
      "-f",
      "rawvideo",
      join(dir, "selected.raw"),
      "-map",
      "[a]",
      "-c:a",
      "pcm_s16le",
      "-f",
      "s16le",
      join(dir, "selected.pcm"),
    ]);
    const selected = await readFile(join(dir, "selected.raw"));
    const frames = plan.segments.flatMap(({ startFrame, endFrame }) =>
      Array.from(
        { length: endFrame - startFrame },
        (_, index) => startFrame + index,
      ),
    );
    expect(selected.length).toBe(plan.outputFrames * 128 * 128);
    expect(frames.map((_, index) => selected[index * 128 * 128])).toEqual(
      frames.map((frame) => frame + 40),
    );
    const padded = Buffer.concat([audio, Buffer.alloc(1000 * 2)]);
    const expected = Buffer.concat(
      plan.segments.map(({ startFrame, endFrame }) =>
        padded.subarray(startFrame * 1600 * 2, endFrame * 1600 * 2),
      ),
    );
    expect(await readFile(join(dir, "selected.pcm"))).toEqual(expected);
  },
);

test.skipIf(!referenceFfmpeg)(
  "fades only five milliseconds at segment edges without changing timing",
  async () => {
    const { dir, source, audio } = await fixture();
    await run("ffmpeg", [
      "-v",
      "error",
      "-i",
      source,
      "-filter_complex",
      speechFilters(plan, true),
      "-map",
      "[v]",
      "-fps_mode",
      "passthrough",
      "-f",
      "framecrc",
      join(dir, "frames.txt"),
      "-map",
      "[a]",
      "-c:a",
      "pcm_s16le",
      "-f",
      "s16le",
      join(dir, "faded.pcm"),
    ]);
    const faded = await readFile(join(dir, "faded.pcm"));
    const padded = Buffer.concat([audio, Buffer.alloc(2000)]);
    expect(faded.length).toBe(plan.outputFrames * 1600 * 2);
    const frameLines = (await readFile(join(dir, "frames.txt"), "utf8"))
      .split("\n")
      .filter((line) => line && !line.startsWith("#"));
    expect(frameLines).toHaveLength(plan.outputFrames);
    for (const segment of plan.segments) {
      const start = segment.outputStartFrame * 1600;
      const end = start + (segment.endFrame - segment.startFrame) * 1600;
      expect(faded.readInt16LE(start * 2)).toBe(0);
      expect(Math.abs(faded.readInt16LE((end - 1) * 2))).toBeLessThan(50);
      // Samples beyond the 240-sample fades remain byte-for-byte unchanged.
      expect(faded.subarray((start + 240) * 2, (end - 240) * 2)).toEqual(
        padded.subarray(
          (segment.startFrame * 1600 + 240) * 2,
          (segment.endFrame * 1600 - 240) * 2,
        ),
      );
      if (start > 0)
        expect(
          Math.abs(
            faded.readInt16LE((start - 1) * 2) - faded.readInt16LE(start * 2),
          ),
        ).toBeLessThan(50);
    }
  },
);

test.skipIf(!referenceFfmpeg)(
  "encodes a playable cut with exact frame duration and private durable logs",
  async () => {
    const { dir, source } = await fixture();
    const output = join(dir, "cut.mp4");
    const progress: number[] = [];
    try {
      await cutSpeechVideo(source, output, plan, (value) =>
        progress.push(value),
      );
    } catch (cause) {
      throw new Error(await readFile(`${output}.ffmpeg.log`, "utf8"), {
        cause,
      });
    }
    const { stdout } = await run("ffprobe", [
      "-v",
      "error",
      "-show_streams",
      "-of",
      "json",
      output,
    ]);
    const streams = JSON.parse(stdout).streams;
    const video = streams.find(
      (stream: { codec_type: string }) => stream.codec_type === "video",
    );
    const audio = streams.find(
      (stream: { codec_type: string }) => stream.codec_type === "audio",
    );
    expect(Number(video.nb_frames)).toBe(plan.outputFrames);
    expect(Number(video.duration)).toBeCloseTo(plan.outputFrames / 30, 5);
    expect(audio.channels).toBe(1);
    expect(Number(audio.sample_rate)).toBe(48000);
    expect(
      Math.abs(Number(audio.duration) - Number(video.duration)),
    ).toBeLessThan(1024 / 48000);
    await run("ffmpeg", ["-v", "error", "-i", output, "-f", "null", "-"]);
    expect(progress.at(-1)).toBe(1);
    expect(await readFile(`${output}.progress.log`, "utf8")).toContain(
      "progress=end",
    );
    for (const path of [
      output,
      `${output}.ffmpeg.log`,
      `${output}.progress.log`,
    ])
      expect((await stat(path)).mode & 0o777).toBe(0o600);
    await expect(cutSpeechVideo(source, output, plan)).rejects.toThrow();
  },
  20_000,
);
