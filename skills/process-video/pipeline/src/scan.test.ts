import { expect, test } from "vitest";
import { run } from "./media.js";
import type { Sample } from "./privacy.js";
import { frameSelection, scanClip } from "./scan.js";

const frameCount = 10_729;
const sparse = Array.from(
  { length: Math.ceil(frameCount / 15) },
  (_, i) => i * 15,
);
sparse.push(frameCount - 1);
const first = 137;
const coarse = new Set(sparse.map((frame) => frame + first));
const ranges = Array.from({ length: frameCount }, (_, i) => i + first).filter(
  (frame) => !coarse.has(frame),
);

test.each([
  { name: "six-minute sparse scan including its last frame", frames: sparse },
  { name: "set of disjoint ranges after a nonzero trim", frames: ranges },
  { name: "single-frame trimmed scan", frames: [first] },
])("selects the exact source frames for a $name", async ({ frames }) => {
  // Tiny generated frames exercise FFmpeg's real expression parser without OCR,
  // models, recordings or network access. At 1 fps, output PTS is the source ID.
  const { stdout } = await run("ffmpeg", [
    "-v",
    "error",
    "-f",
    "lavfi",
    "-i",
    `nullsrc=s=16x16:r=1:d=${first + frameCount}`,
    "-vf",
    `select='${frameSelection(frames)}'`,
    "-fps_mode",
    "passthrough",
    "-threads",
    "1",
    "-f",
    "framecrc",
    "pipe:1",
  ]);
  const selected = stdout
    .split("\n")
    .filter((line) => line && !line.startsWith("#"))
    .map((line) => Number(line.split(",")[2]));
  expect(selected).toEqual(frames);
});

test("keeps repeated email detections at two frames per second", async () => {
  const calls: number[][] = [];
  const report = await scanClip(
    "fixture",
    "unused",
    137,
    1800,
    async (_input, _dir, frames) => {
      calls.push(frames);
      return frames.map((frame) => ({
        frame,
        rows: [
          { text: "test@example.com", score: 0.99, box: [20, 30, 200, 60] },
        ],
      }));
    },
  );
  expect(calls).toEqual([
    [...Array.from({ length: 120 }, (_, i) => 137 + i * 15), 1936],
  ]);
  expect(report.reason).toBeUndefined();
  expect(report.findings).toHaveLength(1);
});

test("waits for URL choices after one complete scan and uses only selected rows", async () => {
  const chosen = "https://example.com/chosen";
  const ignored = "https://example.com/ignored";
  const samples: Sample[] = [0, 15, 30, 44].map((frame) => ({
    frame,
    rows: [
      { text: "test@example.com", score: 0.99, box: [20, 30, 200, 60] },
      { text: chosen, score: 0.99, box: [20, 100, 400, 130] },
      { text: ignored, score: 0.99, box: [20, 200, 400, 230] },
    ],
  }));
  const choices = Promise.withResolvers<Set<string>>();
  const reviewStarted = Promise.withResolvers<void>();
  let reads = 0;
  let completed = false;
  const pending = scanClip(
    "fixture",
    "unused",
    0,
    45,
    async () => {
      reads++;
      return samples;
    },
    {
      onReview: async (observed) => {
        expect(observed).toEqual(samples);
        reviewStarted.resolve();
        return choices.promise;
      },
    },
  ).then((report) => {
    completed = true;
    return report;
  });
  await reviewStarted.promise;
  expect(reads).toBe(1);
  expect(completed).toBe(false);
  choices.resolve(new Set([chosen]));
  const report = await pending;
  expect(reads).toBe(1);
  expect(report.findings).toHaveLength(2);
  expect(report.findings.map(({ reason }) => reason)).toEqual([
    "email",
    "selected URL",
  ]);
});

test("aborts when URL selection fails instead of rendering without the choices", async () => {
  await expect(
    scanClip("fixture", "unused", 0, 1, async () => [{ frame: 0, rows: [] }], {
      onReview: async () => {
        throw new Error("selection unavailable");
      },
    }),
  ).rejects.toThrow("selection unavailable");
});
