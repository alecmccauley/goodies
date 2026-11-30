import { fps, height, width } from "./core.js";

export type Box = [left: number, top: number, right: number, bottom: number];
type Row = { text: string; score: number; box: Box };
export type Sample = { frame: number; rows: Row[] };

export function parseOcr(value: unknown, frames: number[]): Sample[] {
  if (
    !Array.isArray(value) ||
    value.length !== frames.length ||
    !value.every(
      (sample: Sample, i) =>
        sample?.frame === frames[i] &&
        Array.isArray(sample.rows) &&
        sample.rows.every(
          (row) =>
            typeof row?.text === "string" &&
            row.text.trim() &&
            Number.isFinite(row.score) &&
            row.score >= 0 &&
            row.score <= 1 &&
            Array.isArray(row.box) &&
            row.box.length === 4 &&
            row.box.every(Number.isFinite) &&
            row.box[0] >= 0 &&
            row.box[1] >= 0 &&
            row.box[2] <= width &&
            row.box[3] <= height &&
            row.box[2] > row.box[0] &&
            row.box[3] > row.box[1],
        ),
    )
  ) {
    throw new Error("Invalid OCR response");
  }
  return value;
}

const emailPattern = /[\w.+%-]+@[\w.-]+\.[a-z]{2,}/i;
// These patterns protect outbound reviewer text; they do not select blur boxes.
const redactionPatterns = [
  ["email", emailPattern],
  [
    "phone",
    /(?<![\w.])(?:\+(?:\d[ .()-]{0,2}){6,14}\d|(?:\d{1,3}[ .-])?(?:(?:\(\d{3}\)[ .-]?|\d{3}[ .-])\d{3}[ .-]?\d{4}|\d{6}[ .-]\d{4}))\b/,
  ],
  [
    "url",
    /(?:https?:\/\/|www\.)[^\s]+|\b(?:[a-z0-9-]+\.)+(?:com|org|net|edu|gov|io|ca)\b[^\s]*/i,
  ],
  [
    "credential",
    /\b(?:sk[-–]|sk_(?:live|test)_|ghp_|github_pat_|AKIA|xox[a-z]-|whsec_)[\w.*-]+|\beyJ[\w-]+\.[\w-]+\.[\w-]+/i,
  ],
] as const;

function highEntropy(text: string) {
  const mixedCase = /[A-Z]/.test(text) && /[a-z]/.test(text);
  if (
    !/\d/.test(text) ||
    !/[a-z]/i.test(text) ||
    !(mixedCase || /[+=]/.test(text)) ||
    /^[a-f0-9]{40}$/i.test(text)
  )
    return false;
  const counts = new Map<string, number>();
  for (const char of text) counts.set(char, (counts.get(char) ?? 0) + 1);
  return (
    [...counts.values()].reduce((entropy, count) => {
      const probability = count / text.length;
      return entropy - probability * Math.log2(probability);
    }, 0) >= 3.5
  );
}

const tokens = /[\w+/=-]{20,}/g;
/** Select email addresses only; URL patterns require a separate explicit policy. */
export function detect(text: string) {
  return emailPattern.test(text) ? "email" : undefined;
}

export function redact(text: string) {
  for (const [, pattern] of redactionPatterns) {
    text = text.replace(
      new RegExp(pattern.source, `${pattern.flags}g`),
      "[redacted]",
    );
  }
  return text.replace(tokens, (token) =>
    highEntropy(token) ? "[redacted]" : token,
  );
}

type Keyframe = { frame: number; box: Box };
type Finding = {
  reason: string;
  start: number;
  end: number;
  preview: number;
  boxes: Box[];
};
const hold = Math.round(0.3 * fps);

function pad([left, top, right, bottom]: Box, amount = 0.15): Box {
  const x = (right - left) * amount;
  const y = (bottom - top) * amount;
  return [
    Math.max(0, Math.floor(left - x)),
    Math.max(0, Math.floor(top - y)),
    Math.min(width, Math.ceil(right + x)),
    Math.min(height, Math.ceil(bottom + y)),
  ];
}

function iou(a: Box, b: Box) {
  const overlap =
    Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
    Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  return (
    overlap /
    ((a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - overlap)
  );
}

export function track(
  samples: Sample[],
  first: number,
  last: number,
  flagged: Set<string>,
) {
  type Track = { reason: string; points: Keyframe[] };
  const tracks = new Set<Track>();
  const byText = new Map<string, Track>();
  let previousTracks: Track[] = [];
  for (const { frame, rows } of samples) {
    const used = new Set<Track>();
    for (const { text, box } of rows) {
      const reason =
        detect(text) ?? (flagged.has(text) ? "selected URL" : undefined);
      if (!reason) continue;
      let closest: Track | undefined;
      let best = 0.5;
      for (const track of previousTracks) {
        const prior = track.points.at(-1);
        if (!prior || frame - prior.frame > hold * 2 || used.has(track))
          continue;
        const overlap = iou(prior.box, box);
        if (overlap > best) {
          best = overlap;
          closest = track;
        }
      }
      const exact = byText.get(text);
      const track =
        closest ?? (exact && !used.has(exact) ? exact : { reason, points: [] });
      track.points.push({ frame, box });
      byText.set(text, track);
      tracks.add(track);
      used.add(track);
    }
    previousTracks = [...used];
  }

  const findings: Finding[] = [];
  for (const { reason, points } of tracks) {
    // A selected URL must not grow into the next, unselected URL on the line.
    const padded = (box: Box) => pad(box, reason === "selected URL" ? 0 : 0.15);
    let head = points[0];
    let previous = head;
    if (!head || !previous) continue;
    let start = Math.max(first, head.frame - hold);
    let boxes: Box[] = Array<Box>(head.frame - start).fill(padded(head.box));
    for (const next of [...points.slice(1), undefined]) {
      const gap = next ? next.frame - previous.frame : Infinity;
      if (next && gap <= hold * 2) {
        const box = previous.box;
        for (let offset = 0; offset < gap; offset++) {
          boxes.push(
            padded(
              box.map(
                (edge, i) =>
                  edge + (((next.box[i] ?? edge) - edge) * offset) / gap,
              ) as Box,
            ),
          );
        }
      } else {
        const end = Math.min(last, previous.frame + hold);
        boxes.push(
          ...Array<Box>(end - previous.frame + 1).fill(padded(previous.box)),
        );
        findings.push({ reason, start, end, preview: head.frame, boxes });
        if (!next) break;
        head = next;
        start = Math.max(first, next.frame - hold);
        boxes = Array<Box>(next.frame - start).fill(padded(next.box));
      }
      previous = next;
    }
  }
  return findings;
}
