import { fps } from "./core.js";
import type { Sample } from "./privacy.js";

/** A review choice; discovering a URL does not authorize hiding it. */
export type UrlCandidate = {
  id: number;
  url: string;
  firstSeconds: number;
  lastSeconds: number;
  frames: number[];
  rowTexts: string[];
};

// Bare domains use an explicit common-suffix list so source filenames and dotted
// code are not offered as URLs. Explicit http(s) URLs also support local hosts.
const urls =
  /(?<![\w@.-])(?:https?:\/\/|www\.)[^\s<>"'`]+|(?<![\w@./\\-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+(?:com|org|net|edu|gov|io|ca|app|dev|co|uk|ai|us|me|info|biz|cloud|tech|site|xyz|online|store|design)(?![\w@-]|\.[\w-])(?::\d+)?(?:[/?#][^\s<>"'`]*)?/giu;

function trimUrl(value: string) {
  let previous: string;
  do {
    previous = value;
    value = value.replace(/[.,;:!?"'“”‘’]+$/u, "");
    for (const [open, close] of [
      ["(", ")"],
      ["[", "]"],
      ["{", "}"],
    ] as const) {
      if (
        value.endsWith(close) &&
        value.split(close).length > value.split(open).length
      )
        value = value.slice(0, -1);
    }
  } while (value !== previous);
  return value;
}

/** Deduplicate exact URLs and provide stable IDs in source-time/URL order. */
export function collectUrlCandidates(samples: Sample[]): UrlCandidate[] {
  const found = new Map<
    string,
    { frames: Set<number>; rowTexts: Set<string> }
  >();
  for (const { frame, rows } of samples) {
    for (const { text } of rows) {
      for (const match of text.matchAll(urls)) {
        const url = trimUrl(match[0]);
        try {
          new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`);
        } catch {
          continue;
        }
        const entry = found.get(url) ?? {
          frames: new Set(),
          rowTexts: new Set(),
        };
        entry.frames.add(frame);
        entry.rowTexts.add(text);
        found.set(url, entry);
      }
    }
  }
  return [...found]
    .map(([url, entry]) => {
      const frames = [...entry.frames].sort((a, b) => a - b);
      return {
        id: 0,
        url,
        firstSeconds: (frames[0] ?? 0) / fps,
        lastSeconds: (frames.at(-1) ?? 0) / fps,
        frames,
        rowTexts: [...entry.rowTexts].sort(),
      };
    })
    .sort(
      (a, b) =>
        a.firstSeconds - b.firstSeconds ||
        (a.url < b.url ? -1 : a.url > b.url ? 1 : 0),
    )
    .map((candidate, i) => ({ ...candidate, id: i + 1 }));
}

/** Map explicit reviewed IDs back to exact OCR rows; empty selection hides none. */
export function selectedUrlRows(
  candidates: UrlCandidate[],
  ids: number[],
): Set<string> {
  const byId = new Map(
    candidates.map((candidate) => [candidate.id, candidate]),
  );
  const selected = new Set<string>();
  for (const id of ids) {
    const candidate = byId.get(id);
    if (!Number.isSafeInteger(id) || !candidate)
      throw new Error(`Unknown URL selection: ${id}`);
    for (const text of candidate.rowTexts) selected.add(text);
  }
  return selected;
}
