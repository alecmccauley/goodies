import { expect, test } from "vitest";
import { captionGroups, type Word } from "./core.js";
import { editTimeline } from "./edited-timeline.js";
import type { Box } from "./privacy.js";
import { planSpeechEdit } from "./speech-edit.js";

const words: Word[] = [
  { word: "First", start: 1.2, end: 1.4 },
  { word: "phrase", start: 1.5, end: 1.7 },
  { word: "Next", start: 3.2, end: 3.4 },
  { word: "phrase", start: 3.5, end: 3.7 },
];
const plan = planSpeechEdit(words, 30, 120);
const box = (frame: number): Box => [frame, 20, frame + 10, 40];
const findings = [
  {
    reason: "email",
    start: 30,
    end: 149,
    preview: 90,
    boxes: Array.from({ length: 120 }, (_, i) => box(i + 30)),
  },
  {
    reason: "selected URL",
    start: 50,
    end: 105,
    preview: 100,
    boxes: Array.from({ length: 56 }, (_, i) => box(i + 50)),
  },
  {
    reason: "email",
    start: 70,
    end: 75,
    preview: 72,
    boxes: Array.from({ length: 6 }, (_, i) => box(i + 70)),
  },
];

test("preserves source caption groups instead of joining speech across removed pauses", () => {
  const edited = editTimeline(words, findings, plan);
  expect(edited.groups.map((group) => group.map((word) => word.word))).toEqual([
    ["First", "phrase"],
    ["Next", "phrase"],
  ]);
  expect(captionGroups(edited.words)).toHaveLength(1);
  expect(edited.words.map((word) => word.word)).toEqual(
    words.map((word) => word.word),
  );
  for (const [i, word] of edited.words.entries()) {
    const original = words[i] as Word;
    expect(word.end - word.start).toBeCloseTo(original.end - original.start);
  }
});

test("maps every retained box exactly with nonzero source offset and inclusive finding ends", () => {
  const edited = editTimeline(words, findings, plan);
  let expectedCount = 0;
  for (const segment of plan.segments) {
    for (let frame = segment.startFrame; frame < segment.endFrame; frame++) {
      const source = plan.sourceStartFrame + frame;
      const output = segment.outputStartFrame + frame - segment.startFrame;
      const expected = findings.flatMap((f) =>
        source >= f.start && source <= f.end ? [f.boxes[source - f.start]] : [],
      );
      const actual = edited.findings.flatMap((f) =>
        output >= f.start && output <= f.end ? [f.boxes[output - f.start]] : [],
      );
      expect(actual).toEqual(expected);
      expectedCount += expected.length;
    }
  }
  expect(edited.findings.reduce((sum, f) => sum + f.boxes.length, 0)).toBe(
    expectedCount,
  );
  expect(
    edited.findings.every((f) => f.preview >= f.start && f.preview <= f.end),
  ).toBe(true);
  expect(
    edited.findings.every((f) => f.boxes.length === f.end - f.start + 1),
  ).toBe(true);
  expect(edited.findings).toHaveLength(4);
});

test("handles a single retained frame and no findings without losing the last box", () => {
  const one = planSpeechEdit([{ word: "yes", start: 1, end: 1 }], 30, 1, {
    prePadding: 0,
    postPadding: 0,
  });
  const finding = {
    reason: "email",
    start: 30,
    end: 30,
    preview: 30,
    boxes: [box(30)],
  };
  expect(
    editTimeline([{ word: "yes", start: 1, end: 1 }], [finding], one).findings,
  ).toEqual([{ ...finding, start: 0, end: 0, preview: 0 }]);
  expect(editTimeline([], [], planSpeechEdit([], 30, 1)).findings).toEqual([]);
});
