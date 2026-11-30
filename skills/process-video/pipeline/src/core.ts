/** A transcript word timestamped in seconds on the source timeline. */
export type Word = { word: string; start: number; end: number };
export const fps = 30;
export const width = 1080;
export const height = 1920;

/** Plan a conservative cut. Flagged clips retain the full source. */
export function planTrim(
  words: readonly Word[],
  silence: string,
  duration: number,
) {
  const flag = (reason: string) => ({
    start: 0,
    end: duration,
    flagged: true,
    reason,
  });
  const first = words[0];
  if (!first) return flag("No speech");
  const last = Math.max(...words.map(({ end }) => end));
  const events = Array.from(
    silence.matchAll(/silence_(?:start|end): [\d.]+/g),
    ([event]) => event,
  );
  const intervals = Array.from(
    events
      .join("\n")
      .matchAll(/silence_start: ([\d.]+)(?:\nsilence_end: ([\d.]+))?/g),
    ([, start, end]) => ({
      start: Number(start),
      end: end === undefined ? duration : Number(end),
    }),
  );
  const trailing = duration - last;
  if (trailing < -1 / fps) return flag("Transcript extends past the source");
  if (trailing > 2) return flag("Long tail after last word");
  if (
    trailing > 0.6 &&
    !intervals.some(
      ({ start, end }) => start <= last + 0.5 && end >= duration - 1 / fps,
    )
  )
    return flag("Silence did not confirm tail");
  const leading = intervals[0];
  const start =
    leading && leading.start <= 1 / fps && leading.end <= first.start + 1 / fps
      ? Math.max(
          0,
          Math.floor((Math.min(first.start, leading.end) - 0.4) * fps) / fps,
        )
      : 0;
  const end = trailing > 0.6 ? Math.ceil((last + 0.5) * fps) / fps : duration;
  return {
    start,
    end,
    flagged: false,
    reason:
      start > 0 || end < duration ? "Confirmed silence" : "Kept full clip",
  };
}

/** Split captions at pauses and limit how many words occupy the screen. */
export function captionGroups(words: readonly Word[]) {
  const groups: Word[][] = [];
  for (const word of words) {
    const group = groups.at(-1);
    const last = group?.at(-1);
    if (!group || !last || group.length >= 4 || word.start - last.end > 0.5)
      groups.push([word]);
    else group.push(word);
  }
  return groups;
}

const firstFrame = (seconds: number) => Math.ceil(seconds * fps - 1e-8);

/** Highlight short and zero-length words for at least one frame. */
export function wordActive(word: Word, frame: number) {
  const start = firstFrame(word.start);
  return frame >= start && frame < Math.max(start + 1, firstFrame(word.end));
}

/** Hold completed caption groups for up to half a second between groups. */
export function activeCaption(groups: Word[][], frame: number) {
  return groups.find((words, index) => {
    const start = firstFrame(words[0]?.start ?? Infinity);
    const next = firstFrame(groups[index + 1]?.[0]?.start ?? Infinity);
    const end = Math.max(
      ...words.map(({ start, end }) =>
        Math.max(firstFrame(start) + 1, firstFrame(end + 0.5)),
      ),
    );
    return frame >= start && frame < Math.min(next, end);
  });
}
