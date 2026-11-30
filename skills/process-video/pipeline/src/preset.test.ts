import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { loadPreset, parsePreset, standardPreset } from "./preset.js";

test("loads the standard workflow and resolves its separate vocabulary", async () => {
  const loaded = await loadPreset();
  expect(loaded.preset).toEqual(standardPreset);
  expect(loaded.preset).toMatchObject({
    captions: { topPercent: 20 },
    speech: { pauseThreshold: 0.75, prePadding: 0.15, postPadding: 0.2 },
    render: {
      concurrency: 2,
      macHardwareAcceleration: "required",
      macGraphics: "angle",
    },
    privacy: { samplingFps: 2, emails: "automatic", urls: "manual" },
  });
  expect(loaded.vocabularyPath).toMatch(/pipeline\/vocabulary\.json$/);
});

test("resolves custom vocabulary relative to the preset, not the invocation directory", async () => {
  const dir = await mkdtemp(join(tmpdir(), "video-preset-"));
  try {
    await writeFile(
      join(dir, "custom.json"),
      JSON.stringify({ ...standardPreset, vocabularyFile: "words.json" }),
    );
    const loaded = await loadPreset(join(dir, "custom.json"));
    expect(loaded.vocabularyPath).toBe(join(dir, "words.json"));
  } finally {
    await rm(dir, { recursive: true });
  }
});

test("loads legacy presets and partial brand overrides without a design dependency", () => {
  const { branding, ...legacy } = standardPreset;
  expect(parsePreset(legacy).branding).toEqual(branding);
  expect(
    parsePreset({ ...legacy, branding: { highlightColor: "#0044AA" } }).branding,
  ).toEqual({ ...branding, highlightColor: "#0044AA" });
});

test("retains custom colors, fonts and dimensions without mutating the preset", () => {
  const branding = {
    textColor: "#102030",
    backgroundColor: "#FFFFFFEE",
    highlightColor: "#ABCDEF",
    fontFamily: "Arial, sans-serif",
    fontSize: 48,
    fontWeight: 700,
    paddingX: 12,
    paddingY: 8,
    borderRadius: 0,
  };
  const parsed = parsePreset({ ...standardPreset, branding });
  expect(parsed.branding).toEqual(branding);
  parsed.branding.textColor = "#000000";
  expect(branding.textColor).toBe("#102030");
});

test.each([
  null,
  [],
  "blue",
  { textColor: "url(https://example.com/image.png)" },
  { backgroundColor: "red" },
  { highlightColor: "#12" },
  { fontFamily: 'url("https://example.com/font.woff")' },
  { fontFamily: "   " },
  { fontSize: 0 },
  { fontSize: 121 },
  { fontWeight: 650 },
  { paddingX: -1 },
  { paddingY: Number.NaN },
  { borderRadius: 121 },
  { typoColor: "#FFFFFF" },
])("rejects invalid brand configuration: %j", (branding) => {
  expect(() => parsePreset({ ...standardPreset, branding })).toThrow("preset");
});

test.each([
  { ...standardPreset, version: 2 },
  { ...standardPreset, captions: { topPercent: -1 } },
  {
    ...standardPreset,
    speech: { ...standardPreset.speech, pauseThreshold: 0 },
  },
  {
    ...standardPreset,
    speech: { ...standardPreset.speech, prePadding: Infinity },
  },
  { ...standardPreset, render: { ...standardPreset.render, concurrency: 1.5 } },
  {
    ...standardPreset,
    render: { ...standardPreset.render, macHardwareAcceleration: "disable" },
  },
  { ...standardPreset, privacy: { ...standardPreset.privacy, samplingFps: 4 } },
  {
    ...standardPreset,
    privacy: { ...standardPreset.privacy, urls: "automatic" },
  },
  { ...standardPreset, vocabularyFile: "" },
])("rejects unsupported or invalid preset settings", (value) => {
  expect(() => parsePreset(value)).toThrow("preset");
});
