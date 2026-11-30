import { expect, test } from "vitest";
import {
  planSpeechEdit,
  retimeWords,
  sourceFrameToOutput,
} from "./speech-edit.js";

const word = (start: number, end: number, text = "spoken") => ({
  word: text,
  start,
  end,
});

test("removes long pauses while retaining natural pauses and every word", () => {
  const words = [
    word(1, 1.4, "one"),
    word(1.8, 2, "two"),
    word(4, 4.2, "three"),
  ];
  const plan = planSpeechEdit(words, 0, 180);
  expect(plan).toMatchObject({
    segments: [
      { startFrame: 25, endFrame: 66, outputStartFrame: 0 },
      { startFrame: 115, endFrame: 132, outputStartFrame: 41 },
    ],
    inputFrames: 180,
    outputFrames: 58,
    removedFrames: 122,
    flagged: false,
  });
  const timed = retimeWords(words, plan, 0);
  expect(timed.map(({ word }) => word)).toEqual(["one", "two", "three"]);
  for (const [index, original] of words.entries())
    expect((timed[index]?.end ?? 0) - (timed[index]?.start ?? 0)).toBeCloseTo(
      original.end - original.start,
    );
  expect((timed[1]?.start ?? 0) - (timed[0]?.end ?? 0)).toBeCloseTo(0.4);
  expect(timed[2]?.start).toBeCloseTo(46 / 30);
});

test("keeps a pause exactly at the threshold", () => {
  expect(
    planSpeechEdit([word(0.5, 1), word(1.75, 2)], 0, 90).segments,
  ).toHaveLength(1);
  expect(
    planSpeechEdit([word(0.5, 1), word(1.751, 2)], 0, 90).segments,
  ).toHaveLength(2);
});

test("unions overlapping padding instead of duplicating video or audio", () => {
  const words = [word(1, 1.2), word(1.5, 1.7)];
  const plan = planSpeechEdit(words, 0, 90, {
    pauseThreshold: 0.1,
    prePadding: 0.2,
    postPadding: 0.2,
  });
  expect(plan.segments).toEqual([
    { startFrame: 24, endFrame: 57, outputStartFrame: 0 },
  ]);
  expect(plan.outputFrames).toBe(33);
  expect(retimeWords(words, plan, 0)).toHaveLength(2);
});

test("sorts overlapping word timings without losing the longer speech interval", () => {
  const words = [word(1.5, 1.6, "inside"), word(1, 2, "long")];
  const plan = planSpeechEdit(words, 0, 90);
  expect(plan.segments).toEqual([
    { startFrame: 25, endFrame: 66, outputStartFrame: 0 },
  ]);
  expect(retimeWords(words, plan, 0).map(({ word }) => word)).toEqual([
    "long",
    "inside",
  ]);
  expect(words[0]?.word).toBe("inside");
});

test("clamps padding to video edges while preserving the final word", () => {
  const words = [word(0, 0.1), word(0.9, 1)];
  const plan = planSpeechEdit(words, 0, 30);
  expect(plan.segments).toEqual([
    { startFrame: 0, endFrame: 9, outputStartFrame: 0 },
    { startFrame: 22, endFrame: 30, outputStartFrame: 9 },
  ]);
  expect(retimeWords(words, plan, 0).at(-1)?.end).toBeCloseTo(
    plan.outputFrames / 30,
  );
});

test("retains one frame for a zero-duration word with no padding", () => {
  const words = [word(0, 0)];
  const plan = planSpeechEdit(words, 0, 30, { prePadding: 0, postPadding: 0 });
  expect(plan.segments).toEqual([
    { startFrame: 0, endFrame: 1, outputStartFrame: 0 },
  ]);
  expect(retimeWords(words, plan, 0)).toEqual(words);
});

test("preserves the full video with a flag when there are no transcript words", () => {
  const plan = planSpeechEdit([], 90, 60);
  expect(plan).toMatchObject({
    segments: [{ startFrame: 0, endFrame: 60, outputStartFrame: 0 }],
    inputFrames: 60,
    outputFrames: 60,
    removedFrames: 0,
    flagged: true,
  });
  expect(plan.reason).toMatch(/no transcript words/i);
  expect(retimeWords([], plan, 90)).toEqual([]);
});

test("uses rendered-input frames after a nonzero source trim", () => {
  const words = [word(10.5, 10.9), word(12, 12.3)];
  const plan = planSpeechEdit(words, 300, 90);
  expect(plan.segments).toEqual([
    { startFrame: 10, endFrame: 33, outputStartFrame: 0 },
    { startFrame: 55, endFrame: 75, outputStartFrame: 23 },
  ]);
  const timed = retimeWords(words, plan, 300);
  expect(timed[0]?.start).toBeCloseTo(5 / 30);
  expect(timed[1]?.start).toBeCloseTo(28 / 30);
  expect(sourceFrameToOutput(55, plan)).toBe(23);
  expect(sourceFrameToOutput(40, plan)).toBeUndefined();
});

test.each([
  [word(-0.1, 0.2)],
  [word(0.5, 1.01)],
  [word(1, 1)],
  [word(Number.NaN, 0.5)],
  [word(0.5, 0.4)],
  [word(0.1, 0.2, " ")],
])(
  "rejects invalid or out-of-range speech rather than dropping it",
  (candidate) => {
    expect(() => planSpeechEdit([candidate], 0, 30)).toThrow(/word/i);
  },
);

test("rejects retiming a word through a removed gap or with a different source offset", () => {
  const plan = planSpeechEdit([word(1, 2), word(4, 4.2)], 0, 180);
  expect(() => retimeWords([word(1.9, 4.1)], plan, 0)).toThrow(/removed/i);
  expect(() => retimeWords([word(1, 2)], plan, 1)).toThrow(/source/i);
  expect(() => retimeWords([word(5.9, 6.1)], plan, 0)).toThrow(/word/i);
});

test.each([
  { pauseThreshold: 0 },
  { pauseThreshold: -1 },
  { pauseThreshold: Number.NaN },
  { prePadding: -0.1 },
  { postPadding: Infinity },
])("rejects invalid edit settings %#", (options) => {
  expect(() => planSpeechEdit([], 0, 30, options)).toThrow(/settings/i);
});

test.each([
  [0, 0],
  [-1, 30],
  [0.5, 30],
  [0, 30.5],
  [Number.MAX_SAFE_INTEGER, 30],
])("rejects invalid source frame range %s/%s", (start, frames) => {
  expect(() => planSpeechEdit([], start, frames)).toThrow(/frame/i);
});
