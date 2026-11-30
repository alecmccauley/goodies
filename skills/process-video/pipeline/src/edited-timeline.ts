import { captionGroups, type Word } from "./core.js";
import type { track } from "./privacy.js";
import { retimeWords, type SpeechEditPlan } from "./speech-edit.js";

/** Move complete source caption groups and each retained blur box onto a cut. */
export function editTimeline(
  words: Word[],
  findings: ReturnType<typeof track>,
  plan: SpeechEditPlan,
) {
  const ordered = words.toSorted((a, b) => a.start - b.start);
  const retimed = retimeWords(ordered, plan, plan.sourceStartFrame);
  let cursor = 0;
  const groups = captionGroups(ordered).map((group) => {
    const result = retimed.slice(cursor, cursor + group.length);
    cursor += group.length;
    return result;
  });
  const mapped: typeof findings = [];
  for (const finding of findings) {
    if (finding.boxes.length !== finding.end - finding.start + 1)
      throw new Error(
        "Privacy finding does not contain one box per source frame",
      );
    for (const segment of plan.segments) {
      const sourceStart = plan.sourceStartFrame + segment.startFrame;
      const first = Math.max(finding.start, sourceStart);
      const lastExclusive = Math.min(
        finding.end + 1,
        plan.sourceStartFrame + segment.endFrame,
      );
      if (first >= lastExclusive) continue;
      const start = segment.outputStartFrame + first - sourceStart;
      const boxes = finding.boxes.slice(
        first - finding.start,
        lastExclusive - finding.start,
      );
      mapped.push({
        reason: finding.reason,
        start,
        end: start + boxes.length - 1,
        preview:
          start +
          Math.max(first, Math.min(finding.preview, lastExclusive - 1)) -
          first,
        boxes,
      });
    }
  }
  return { words: retimed, groups, findings: mapped };
}
