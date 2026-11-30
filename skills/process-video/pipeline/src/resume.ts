import { access, readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { height, width } from "./core.js";
import type { scanClip } from "./scan.js";
import { parseWords } from "./transcribe.js";
import { parseVocabulary } from "./vocabulary.js";

type Scan = Awaited<ReturnType<typeof scanClip>> & {
  intentionallySkipped?: true;
  coverage?: { firstFrame: number; lastFrame: number; sourceFrames: number };
};

async function readJson(path: string) {
  return JSON.parse(await readFile(path, "utf8"));
}

/** Load completed local checkpoints without invoking transcription or OCR. */
export async function loadResume(work: string, input: string) {
  const source = await readJson(join(work, "source.json"));
  if (typeof source?.input !== "string" || resolve(source.input) !== input)
    throw new Error("Resume work directory belongs to a different input");
  const normalized = join(work, "source.mov");
  await access(normalized);
  const words = parseWords(await readJson(join(work, "transcript.json")));
  const vocabulary = parseVocabulary(source.vocabulary);
  const scan: Scan = await readJson(join(work, "privacy-scan.json"));
  if (
    !scan ||
    !Array.isArray(scan.findings) ||
    scan.llm !== "skipped" ||
    !Number.isFinite(scan.ocrSeconds) ||
    scan.ocrSeconds < 0 ||
    (scan.reason !== undefined && typeof scan.reason !== "string") ||
    (scan.intentionallySkipped !== undefined &&
      scan.intentionallySkipped !== true) ||
    (scan.intentionallySkipped &&
      (scan.findings.length !== 0 ||
        scan.ocrSeconds !== 0 ||
        !scan.reason?.trim())) ||
    !scan.findings.every(
      (finding) =>
        finding &&
        typeof finding.reason === "string" &&
        Number.isSafeInteger(finding.start) &&
        finding.start >= 0 &&
        Number.isSafeInteger(finding.end) &&
        finding.end >= finding.start &&
        Number.isSafeInteger(finding.preview) &&
        finding.preview >= finding.start &&
        finding.preview <= finding.end &&
        Array.isArray(finding.boxes) &&
        finding.boxes.length === finding.end - finding.start + 1 &&
        finding.boxes.every(
          (box) =>
            Array.isArray(box) &&
            box.length === 4 &&
            box.every(Number.isFinite) &&
            box[0] >= 0 &&
            box[1] >= 0 &&
            box[2] <= width &&
            box[3] <= height &&
            box[2] > box[0] &&
            box[3] > box[1],
        ),
    )
  )
    throw new Error("Invalid saved privacy scan");
  const privacySkipped = scan.intentionallySkipped === true;
  if (!privacySkipped) {
    const review = await readJson(join(work, "url-review.json"));
    if (
      !Array.isArray(review?.urls) ||
      !Array.isArray(review.selectedIds) ||
      !review.selectedIds.every(
        (id: unknown) =>
          Number.isSafeInteger(id) &&
          review.urls.some((url: { id?: unknown }) => url?.id === id),
      )
    )
      throw new Error("Resume requires completed URL choices");
  }
  const coverage = privacySkipped
    ? scan.coverage
    : await readJson(join(work, "coarse", "metadata.json"));
  let vfrOrNon30 = source.metadata?.vfrOrNon30 === true;
  try {
    const plan = await readJson(join(work, "render-plan.json"));
    vfrOrNon30 ||= plan.metadata?.vfrOrNon30 === true;
  } catch (error) {
    if (!(error instanceof Error && "code" in error && error.code === "ENOENT"))
      throw error;
  }
  return {
    normalized,
    words,
    vocabulary,
    scan,
    coverage,
    vfrOrNon30,
    privacySkipped,
  };
}

/** Prevent saved blur keyframes from being applied to a different trim timeline. */
export function validateResumeBounds(
  saved: Awaited<ReturnType<typeof loadResume>>,
  firstFrame: number,
  frames: number,
) {
  const lastFrame = firstFrame + frames - 1;
  if (
    saved.coverage?.firstFrame !== firstFrame ||
    saved.coverage?.lastFrame !== lastFrame ||
    saved.coverage?.sourceFrames !== frames ||
    saved.scan.findings.some(
      (finding) => finding.start < firstFrame || finding.end > lastFrame,
    )
  )
    throw new Error(
      "Saved privacy scan does not match the resumed trim timeline",
    );
}
