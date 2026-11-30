import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import standard from "../presets/standard.json" with { type: "json" };
import { type CaptionBranding, parseBranding } from "./branding.js";
import type { SpeechEditSettings } from "./speech-edit.js";

/** Reusable presentation and processing settings; privacy policies stay explicit. */
export type PipelinePreset = {
  version: 1;
  name: string;
  captions: { topPercent: number };
  branding: CaptionBranding;
  speech: SpeechEditSettings;
  render: {
    concurrency: number;
    macHardwareAcceleration: "required";
    macGraphics: "angle";
    videoBitrate: string;
  };
  privacy: { samplingFps: 2; emails: "automatic"; urls: "manual" };
  vocabularyFile: string;
};

/** Reject unsupported behavior instead of silently ignoring preset settings. */
export function parsePreset(value: unknown): PipelinePreset {
  const p = value as PipelinePreset | undefined;
  if (
    p?.version !== 1 ||
    typeof p.name !== "string" ||
    !p.name.trim() ||
    !Number.isFinite(p.captions?.topPercent) ||
    p.captions.topPercent < 0 ||
    p.captions.topPercent > 90 ||
    !Number.isFinite(p.speech?.pauseThreshold) ||
    p.speech.pauseThreshold <= 0 ||
    !Number.isFinite(p.speech?.prePadding) ||
    p.speech.prePadding < 0 ||
    !Number.isFinite(p.speech?.postPadding) ||
    p.speech.postPadding < 0 ||
    !Number.isSafeInteger(p.render?.concurrency) ||
    p.render.concurrency < 1 ||
    p.render.concurrency > 32 ||
    p.render.macHardwareAcceleration !== "required" ||
    p.render.macGraphics !== "angle" ||
    typeof p.render.videoBitrate !== "string" ||
    !/^[1-9]\d*[kKmM]$/.test(p.render.videoBitrate) ||
    p.privacy?.samplingFps !== 2 ||
    p.privacy.emails !== "automatic" ||
    p.privacy.urls !== "manual" ||
    typeof p.vocabularyFile !== "string" ||
    !p.vocabularyFile.trim()
  )
    throw new Error("Invalid or unsupported video preset");
  return { ...structuredClone(p), branding: parseBranding(p.branding) };
}

export const standardPreset = parsePreset(standard);

/** Resolve preset-relative assets without depending on the launch directory. */
export async function loadPreset(selection = "standard") {
  const path =
    selection === "standard"
      ? fileURLToPath(new URL("../presets/standard.json", import.meta.url))
      : resolve(selection);
  const preset = parsePreset(JSON.parse(await readFile(path, "utf8")));
  return {
    preset,
    path,
    vocabularyPath: resolve(dirname(path), preset.vocabularyFile),
  };
}
