import { fps, type Word } from "./core.js";

export type SpeechEditSettings = {
  pauseThreshold: number;
  prePadding: number;
  postPadding: number;
};

export type SpeechEditPlan = {
  sourceStartFrame: number;
  inputFrames: number;
  outputFrames: number;
  removedFrames: number;
  settings: SpeechEditSettings;
  /** Input-render frame ranges; endFrame is exclusive. */
  segments: {
    startFrame: number;
    endFrame: number;
    outputStartFrame: number;
  }[];
  flagged: boolean;
  reason?: string;
};

const defaults: SpeechEditSettings = {
  pauseThreshold: 0.75,
  prePadding: 0.15,
  postPadding: 0.2,
};
// Avoid a whole extra frame from binary arithmetic at an exact frame boundary.
const frameEpsilon = 1e-9;

function checkedWords(words: Word[], sourceStartFrame: number, frames: number) {
  if (
    !Number.isSafeInteger(sourceStartFrame) ||
    sourceStartFrame < 0 ||
    !Number.isSafeInteger(frames) ||
    frames <= 0 ||
    !Number.isSafeInteger(sourceStartFrame + frames)
  )
    throw new Error("Expected a valid source frame range");
  const start = sourceStartFrame / fps;
  const end = (sourceStartFrame + frames) / fps;
  if (
    !Array.isArray(words) ||
    !words.every(
      (word) =>
        word &&
        typeof word.word === "string" &&
        word.word.trim() &&
        Number.isFinite(word.start) &&
        Number.isFinite(word.end) &&
        word.start >= start &&
        word.start < end &&
        word.end >= word.start &&
        word.end <= end,
    )
  )
    throw new Error(
      "Word timings must be valid and contained in the input video",
    );
  return [...words].sort((a, b) => a.start - b.start);
}

/** Keep speech and short pauses, with padding rounded outward to whole frames. */
export function planSpeechEdit(
  words: Word[],
  sourceStartFrame: number,
  sourceFrames: number,
  options: Partial<SpeechEditSettings> = {},
): SpeechEditPlan {
  const settings = {
    pauseThreshold: options.pauseThreshold ?? defaults.pauseThreshold,
    prePadding: options.prePadding ?? defaults.prePadding,
    postPadding: options.postPadding ?? defaults.postPadding,
  };
  if (
    !Object.values(settings).every(Number.isFinite) ||
    settings.pauseThreshold <= 0 ||
    settings.prePadding < 0 ||
    settings.postPadding < 0
  )
    throw new Error(
      "Speech edit settings need a positive pause and nonnegative padding",
    );
  const ordered = checkedWords(words, sourceStartFrame, sourceFrames);
  const groups: { start: number; end: number }[] = [];
  for (const word of ordered) {
    const last = groups.at(-1);
    if (last && word.start - last.end <= settings.pauseThreshold)
      last.end = Math.max(last.end, word.end);
    else groups.push({ start: word.start, end: word.end });
  }
  const segments: SpeechEditPlan["segments"] = [];
  for (const group of groups) {
    const startFrame = Math.max(
      0,
      Math.floor((group.start - settings.prePadding) * fps + frameEpsilon) -
        sourceStartFrame,
    );
    const endFrame = Math.min(
      sourceFrames,
      Math.max(
        startFrame + 1,
        Math.ceil((group.end + settings.postPadding) * fps - frameEpsilon) -
          sourceStartFrame,
      ),
    );
    const last = segments.at(-1);
    if (last && startFrame <= last.endFrame)
      last.endFrame = Math.max(last.endFrame, endFrame);
    else segments.push({ startFrame, endFrame, outputStartFrame: 0 });
  }
  // An empty transcript is not evidence that the whole recording is expendable.
  if (!ordered.length)
    segments.push({
      startFrame: 0,
      endFrame: sourceFrames,
      outputStartFrame: 0,
    });
  let outputFrames = 0;
  for (const segment of segments) {
    segment.outputStartFrame = outputFrames;
    outputFrames += segment.endFrame - segment.startFrame;
  }
  return {
    sourceStartFrame,
    inputFrames: sourceFrames,
    outputFrames,
    removedFrames: sourceFrames - outputFrames,
    settings,
    segments,
    flagged: !ordered.length,
    ...(!ordered.length
      ? { reason: "No transcript words; kept the full video" }
      : {}),
  };
}

/** Map a frame of the input render, returning undefined only for removed frames. */
export function sourceFrameToOutput(frame: number, plan: SpeechEditPlan) {
  if (!Number.isSafeInteger(frame) || frame < 0 || frame >= plan.inputFrames)
    throw new Error("Frame is outside the input video");
  const segment = plan.segments.find(
    ({ startFrame, endFrame }) => frame >= startFrame && frame < endFrame,
  );
  return segment
    ? segment.outputStartFrame + frame - segment.startFrame
    : undefined;
}

/** Retime every word onto the edited output; never silently clip or discard speech. */
export function retimeWords(
  words: Word[],
  plan: SpeechEditPlan,
  sourceStartFrame: number,
): Word[] {
  if (sourceStartFrame !== plan.sourceStartFrame)
    throw new Error("Speech edit source offset does not match the transcript");
  return checkedWords(words, sourceStartFrame, plan.inputFrames).map((word) => {
    const start = word.start * fps - sourceStartFrame;
    const end = word.end * fps - sourceStartFrame;
    const segment = plan.segments.find(
      ({ startFrame, endFrame }) =>
        start >= startFrame - frameEpsilon &&
        start < endFrame &&
        end <= endFrame + frameEpsilon,
    );
    if (!segment)
      throw new Error("A word crosses a removed interval in the speech edit");
    const offset = segment.outputStartFrame - segment.startFrame;
    return {
      ...word,
      start: Math.max(segment.outputStartFrame, start + offset) / fps,
      end:
        Math.min(
          segment.outputStartFrame + segment.endFrame - segment.startFrame,
          end + offset,
        ) / fps,
    };
  });
}
