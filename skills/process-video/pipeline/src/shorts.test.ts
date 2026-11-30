import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { run } from "./media.js";
import { inspectShorts, MAX_SHORTS_SECONDS, prepareShorts } from "./shorts.js";

const dirs: string[] = [];
afterEach(async () => {
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })),
  );
});
const sha256 = (data: Buffer) =>
  createHash("sha256").update(data).digest("hex");

test("preview is deterministic, bounded to 179 seconds and does not create files", async () => {
  const dir = await mkdtemp(join(tmpdir(), "shorts-preview-"));
  dirs.push(dir);
  const input = join(dir, "finished.mp4");
  const source = { durationSeconds: 245.933333, sourceSha256: "a".repeat(64) };
  const plan = inspectShorts(input, source);
  expect(plan).toEqual(inspectShorts(input, source));
  expect(plan).toMatchObject({
    durationSeconds: 179,
    frameCount: 5370,
    reusesInput: false,
  });
  expect(plan.path).toContain(
    `${input}.handoff/shorts/${source.sourceSha256}/`,
  );
  expect(plan.path).not.toBe(
    inspectShorts(input, { ...source, sourceSha256: "b".repeat(64) }).path,
  );
  expect(await readdir(dir)).toEqual([]);
});

test.each([1 / 30, 1.5, MAX_SHORTS_SECONDS])(
  "a %s-second final video reuses its original path without encoding",
  async (durationSeconds) => {
    const dir = await mkdtemp(join(tmpdir(), "shorts-reuse-"));
    dirs.push(dir);
    const input = join(dir, "finished.mp4");
    const source = { durationSeconds, sourceSha256: "a".repeat(64) };
    const plan = await prepareShorts(input, source);
    expect(plan).toMatchObject({
      path: input,
      durationSeconds,
      reusesInput: true,
    });
    expect(plan.frameCount).toBeGreaterThan(0);
    expect(await readdir(dir)).toEqual([]);
  },
);

test.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
  "rejects invalid duration %s before doing work",
  (durationSeconds) => {
    expect(() =>
      inspectShorts("finished.mp4", {
        durationSeconds,
        sourceSha256: "a".repeat(64),
      }),
    ).toThrow();
  },
);

test("rejects missing content identity and invalid extension", () => {
  expect(() =>
    inspectShorts("finished.mp4", {
      durationSeconds: 180,
      sourceSha256: "../other",
    }),
  ).toThrow();
  expect(() =>
    inspectShorts("finished.mov", {
      durationSeconds: 180,
      sourceSha256: "a".repeat(64),
    }),
  ).toThrow();
});

test("reuse includes the longest playback duration while keeping video timing separate", () => {
  const source = { durationSeconds: 179, sourceSha256: "a".repeat(64) };
  expect(
    inspectShorts("finished.mp4", { ...source, playbackDurationSeconds: 179 }),
  ).toMatchObject({ reusesInput: true, durationSeconds: 179 });
  expect(
    inspectShorts("finished.mp4", {
      ...source,
      playbackDurationSeconds: 179.008,
    }),
  ).toMatchObject({
    reusesInput: false,
    durationSeconds: 179,
    playbackDurationSeconds: 179,
    frameCount: 5370,
  });
  expect(() =>
    inspectShorts("finished.mp4", {
      ...source,
      playbackDurationSeconds: Number.NaN,
    }),
  ).toThrow();
  expect(() =>
    inspectShorts("finished.mp4", { ...source, playbackDurationSeconds: 0 }),
  ).toThrow();
});

test("cuts an AAC tail that outlasts an exactly 179-second video", async () => {
  const dir = await mkdtemp(join(tmpdir(), "shorts-aac-tail-"));
  dirs.push(dir);
  const input = join(dir, "finished.mp4");
  await run("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    "color=c=gray:s=128x128:r=30:d=179",
    "-f",
    "lavfi",
    "-i",
    "sine=frequency=440:sample_rate=48000:duration=179.008",
    "-c:v",
    "libx264",
    "-preset",
    "ultrafast",
    "-pix_fmt",
    "yuv420p",
    "-c:a",
    "aac",
    input,
  ]);
  const probe = async (path: string) =>
    JSON.parse(
      (
        await run("ffprobe", [
          "-v",
          "error",
          "-show_streams",
          "-show_format",
          "-of",
          "json",
          path,
        ])
      ).stdout,
    );
  const original = await probe(input);
  const video = original.streams.find(
    (stream: { codec_type: string }) => stream.codec_type === "video",
  );
  expect(Number(video.duration)).toBe(179);
  const playbackDurationSeconds = Math.max(
    Number(original.format.duration),
    ...original.streams.map((stream: { duration: string }) =>
      Number(stream.duration),
    ),
  );
  expect(playbackDurationSeconds).toBeGreaterThan(179);
  const source = {
    durationSeconds: Number(video.duration),
    playbackDurationSeconds,
    sourceSha256: sha256(await readFile(input)),
  };
  const output = await prepareShorts(input, source);
  expect(output.reusesInput).toBe(false);
  const prepared = await probe(output.path);
  expect(Number(prepared.format.duration)).toBe(179);
  for (const stream of prepared.streams)
    expect(Number(stream.duration)).toBe(179);
  expect(
    Number(
      prepared.streams.find(
        (stream: { codec_type: string }) => stream.codec_type === "video",
      ).nb_frames,
    ),
  ).toBe(5370);
  expect(Number((await probe(input)).format.duration)).toBe(
    playbackDurationSeconds,
  );
}, 30_000);

test.each([1, 2])(
  "encodes exactly the first 179 seconds, preserving baked pixels and %s audio channel(s), and reuses only verified cache",
  async (channels) => {
    const dir = await mkdtemp(join(tmpdir(), "shorts-render-"));
    dirs.push(dir);
    const input = join(dir, "finished.mp4");
    // Baked white caption / gray privacy patches. The final second is white;
    // seeing it at the end of the cut would expose an off-by-one frame selection.
    await run("ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=black:s=128x128:r=30:d=180",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=440:sample_rate=48000:duration=180",
      "-vf",
      "drawbox=x=12:y=12:w=30:h=12:color=white:t=fill,drawbox=x=80:y=80:w=16:h=16:color=gray:t=fill,drawbox=width=iw:height=ih:color=white:t=fill:enable='gte(t,179)'",
      "-c:v",
      "libx264",
      "-preset",
      "ultrafast",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-ac",
      String(channels),
      input,
    ]);
    const original = await readFile(input);
    const source = { durationSeconds: 180, sourceSha256: sha256(original) };
    const preview = inspectShorts(input, source);
    const progress: number[] = [];
    const prepared = await prepareShorts(input, source, (fraction) => {
      progress.push(fraction);
      if (fraction < 1) expect(existsSync(preview.path)).toBe(false);
    });
    expect(prepared).toEqual(preview);
    expect(progress.at(-1)).toBe(1);
    const { stdout } = await run("ffprobe", [
      "-v",
      "error",
      "-show_streams",
      "-show_format",
      "-of",
      "json",
      prepared.path,
    ]);
    const result = JSON.parse(stdout);
    const video = result.streams.find(
      (stream: { codec_type: string }) => stream.codec_type === "video",
    );
    const audio = result.streams.find(
      (stream: { codec_type: string }) => stream.codec_type === "audio",
    );
    expect(Number(video.nb_frames)).toBe(5370);
    expect(Number(video.duration)).toBe(179);
    expect(Number(audio.duration)).toBe(179);
    expect(Number(result.format.duration)).toBe(179);
    expect([video.width, video.height, audio.channels]).toEqual([
      128,
      128,
      channels,
    ]);
    expect([video.codec_name, audio.codec_name]).toEqual(["h264", "aac"]);

    const framePath = join(dir, "end.gray");
    await run("ffmpeg", [
      "-v",
      "error",
      "-sseof",
      "-0.034",
      "-i",
      prepared.path,
      "-frames:v",
      "1",
      "-pix_fmt",
      "gray",
      "-f",
      "rawvideo",
      framePath,
    ]);
    const pixels = await readFile(framePath);
    expect(pixels).toHaveLength(128 * 128);
    expect(pixels[0]).toBeLessThan(10);
    expect(pixels[18 * 128 + 20]).toBeGreaterThan(240);
    expect(pixels[88 * 128 + 88]).toBeGreaterThan(110);
    expect(pixels[88 * 128 + 88]).toBeLessThan(145);
    const pcmPath = join(dir, "audio.pcm");
    await run("ffmpeg", [
      "-v",
      "error",
      "-i",
      prepared.path,
      "-t",
      "0.1",
      "-vn",
      "-ac",
      "1",
      "-f",
      "s16le",
      pcmPath,
    ]);
    const pcm = await readFile(pcmPath);
    expect(pcm.some((byte) => byte !== 0)).toBe(true);

    const cache = dirname(prepared.path);
    const encoded = await readFile(prepared.path);
    const modified = (await stat(prepared.path)).mtimeMs;
    expect(await prepareShorts(input, source)).toEqual(prepared);
    expect((await stat(prepared.path)).mtimeMs).toBe(modified);
    expect(await readFile(input)).toEqual(original);
    expect(
      await readFile(join(cache, "encode.log.progress"), "utf8"),
    ).toContain("progress=end");
    expect(
      await readFile(join(cache, "decode.log.progress"), "utf8"),
    ).toContain("progress=end");
    const log = await readFile(join(cache, "encode.log"), "utf8");
    expect(log).toContain(
      process.platform === "darwin" ? "h264_videotoolbox" : "libx264",
    );
    expect((await stat(cache)).mode & 0o777).toBe(0o700);
    for (const name of await readdir(cache))
      expect((await stat(join(cache, name))).mode & 0o777).toBe(0o600);

    // A corrupt cache is preserved for investigation, never mistaken for a hit.
    await writeFile(prepared.path, "corrupt cache");
    await expect(prepareShorts(input, source)).rejects.toThrow(
      "cache failed verification",
    );
    expect(await readFile(prepared.path, "utf8")).toBe("corrupt cache");
    expect(encoded.length).toBeGreaterThan(0);
  },
  30_000,
);

test("source changes fail before creating a cache", async () => {
  const dir = await mkdtemp(join(tmpdir(), "shorts-changed-"));
  dirs.push(dir);
  const input = join(dir, "finished.mp4");
  await writeFile(input, "changed source");
  await expect(
    prepareShorts(input, {
      durationSeconds: 180,
      sourceSha256: "a".repeat(64),
    }),
  ).rejects.toThrow("source video changed");
  expect(await readdir(dir)).toEqual(["finished.mp4"]);
});
