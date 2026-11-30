import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";

const renderedFrames = vi.hoisted(() => ({ value: 60 }));

vi.mock("./media.js", async (original) => ({
  ...(await original<typeof import("./media.js")>()),
  normalizeClip: vi.fn(() => {
    throw new Error("Unexpected normalization");
  }),
  probeClip: vi.fn(async (path: string) => ({
    video: {
      codec_type: "video",
      width: 1080,
      height: 1920,
      nb_frames: String(
        path.includes("edited-source") || /clip\.(mov|mp4)$/.test(path)
          ? renderedFrames.value
          : 60,
      ),
    },
    metadata: {
      width: 1080,
      height: 1920,
      duration: 2,
      avgFrameRate: "30/1",
      rFrameRate: "30/1",
      vfrOrNon30: false,
    },
  })),
  run: vi.fn(async () => ({ stdout: "", stderr: "" })),
}));
vi.mock("./transcribe.js", async (original) => ({
  ...(await original<typeof import("./transcribe.js")>()),
  openAiTranscriber: vi.fn(() => {
    throw new Error("Unexpected transcription/API call");
  }),
}));
vi.mock("./scan.js", () => ({
  scanClip: vi.fn(() => {
    throw new Error("Unexpected OCR or URL selection");
  }),
  privacyPreviews: vi.fn(async () => []),
}));
vi.mock("./render.js", () => ({
  renderClip: vi.fn(async (scratch: string, props: { frames: number }) => {
    expect(["saved normalized video", "shortened clean video"]).toContain(
      await readFile(join(scratch, "public", "source.mov"), "utf8"),
    );
    renderedFrames.value = props.frames;
    const path = join(scratch, "clip.mov");
    await writeFile(path, "fixture rendered video");
    return path;
  }),
}));
vi.mock("./speech-render.js", () => ({
  cutSpeechVideo: vi.fn(
    async (input: string, output: string, plan: { outputFrames: number }) => {
      expect(await readFile(input, "utf8")).toBe("saved normalized video");
      renderedFrames.value = plan.outputFrames;
      await writeFile(output, "shortened clean video");
    },
  ),
}));

import { main } from "./cli.js";
import { normalizeClip } from "./media.js";
import { standardPreset } from "./preset.js";
import { renderClip } from "./render.js";
import { scanClip } from "./scan.js";
import { cutSpeechVideo } from "./speech-render.js";
import { openAiTranscriber } from "./transcribe.js";

const directories: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  renderedFrames.value = 60;
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true })),
  );
});

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), "video-resume-test-"));
  directories.push(dir);
  const input = join(dir, "input.mov"),
    work = join(dir, "input.work"),
    out = join(dir, "output");
  await mkdir(join(work, "coarse"), { recursive: true, mode: 0o700 });
  await writeFile(join(work, "source.mov"), "saved normalized video");
  const checkpoints = {
    "source.json": {
      input,
      metadata: { vfrOrNon30: true },
      vocabulary: { terms: ["Strapi"], corrections: {} },
    },
    "transcript.json": [{ word: "Strapi", start: 0.5, end: 1 }],
    "privacy-scan.json": { findings: [], llm: "skipped", ocrSeconds: 12.3 },
    "url-review.json": {
      urls: [{ id: 1, url: "example.com" }],
      selectedIds: [1],
    },
    "coarse/metadata.json": { firstFrame: 0, lastFrame: 59, sourceFrames: 60 },
  };
  for (const [name, data] of Object.entries(checkpoints))
    await writeFile(join(work, name), JSON.stringify(data));
  vi.stubEnv("OPENAI_API_KEY", "");
  vi.stubEnv("VIDEO_OCR_ENGINE", "must-not-be-used");
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  return { input, work, out, args: [input, "--out", out, "--resume", work] };
}

test("resumes through rendering without normalization, API calls, OCR or URL questions", async () => {
  const { work, out, args } = await fixture();
  const original = await readFile(join(work, "privacy-scan.json"), "utf8");
  await main(args);
  expect(normalizeClip).not.toHaveBeenCalled();
  expect(openAiTranscriber).not.toHaveBeenCalled();
  expect(scanClip).not.toHaveBeenCalled();
  expect(renderClip).toHaveBeenCalledOnce();
  expect(await readFile(join(out, "input.mov"), "utf8")).toBe(
    "fixture rendered video",
  );
  expect(
    JSON.parse(await readFile(join(out, "input.json"), "utf8")),
  ).toMatchObject({
    words: [{ word: "Strapi" }],
    privacy: { ocrSeconds: 12.3 },
    resumedFrom: work,
  });
  expect(await readFile(join(work, "privacy-scan.json"), "utf8")).toBe(
    original,
  );
});

test("explicitly skips privacy and retains that choice on resume without OCR artifacts", async () => {
  const { input, work, out } = await fixture();
  vi.mocked(normalizeClip).mockImplementationOnce(async (_input, output) => {
    await writeFile(output, "saved normalized video");
    return false;
  });
  await main([
    input,
    "--out",
    out,
    "--transcript",
    join(work, "transcript.json"),
    "--skip-privacy",
  ]);
  const skippedWork = join(out, "input.work");
  const checkpoint = JSON.parse(
    await readFile(join(skippedWork, "privacy-scan.json"), "utf8"),
  );
  expect(checkpoint).toMatchObject({
    intentionallySkipped: true,
    findings: [],
    ocrSeconds: 0,
    reason: "Privacy scanning intentionally skipped at user request",
    coverage: { firstFrame: 0, lastFrame: 59, sourceFrames: 60 },
  });
  expect(await readdir(skippedWork)).not.toContain("coarse");
  expect(await readdir(skippedWork)).not.toContain("url-review.json");
  const resumedOut = `${out}-resumed`;
  await main([input, "--out", resumedOut, "--resume", skippedWork]);
  for (const directory of [out, resumedOut]) {
    expect(
      JSON.parse(await readFile(join(directory, "input.json"), "utf8")),
    ).toMatchObject({
      privacy: {
        status: "not scanned",
        intentionallySkipped: true,
        reason: "Privacy scanning intentionally skipped at user request",
        ocrSeconds: 0,
        findings: [],
      },
    });
  }
  expect(normalizeClip).toHaveBeenCalledOnce();
  expect(renderClip).toHaveBeenCalledTimes(2);
  for (const [, props] of vi.mocked(renderClip).mock.calls) {
    expect(props.blur).toEqual([]);
  }
  expect(openAiTranscriber).not.toHaveBeenCalled();
  expect(scanClip).not.toHaveBeenCalled();
});

test("still invokes privacy scanning by default", async () => {
  const { input, work, out } = await fixture();
  vi.mocked(normalizeClip).mockImplementationOnce(async (_input, output) => {
    await writeFile(output, "saved normalized video");
    return false;
  });
  await expect(
    main([input, "--out", out, "--transcript", join(work, "transcript.json")]),
  ).rejects.toThrow("Unexpected OCR or URL selection");
  expect(scanClip).toHaveBeenCalledOnce();
  expect(renderClip).not.toHaveBeenCalled();
});

test("does not discard a completed scan when resuming with --skip-privacy", async () => {
  const { args } = await fixture();
  await expect(main([...args, "--skip-privacy"])).rejects.toThrow(
    "Resume retains the saved privacy mode",
  );
  expect(renderClip).not.toHaveBeenCalled();
});

test("rejects a skipped-privacy checkpoint that contains OCR findings", async () => {
  const { work, args } = await fixture();
  await writeFile(
    join(work, "privacy-scan.json"),
    JSON.stringify({
      intentionallySkipped: true,
      findings: [
        {
          reason: "email",
          start: 0,
          end: 0,
          preview: 0,
          boxes: [[1, 1, 5, 5]],
        },
      ],
      llm: "skipped",
      ocrSeconds: 0,
      reason: "Privacy scanning intentionally skipped at user request",
      coverage: { firstFrame: 0, lastFrame: 59, sourceFrames: 60 },
    }),
  );
  await expect(main(args)).rejects.toThrow("Invalid saved privacy scan");
  expect(renderClip).not.toHaveBeenCalled();
});

test("refuses an unfinished URL decision", async () => {
  const { work, args } = await fixture();
  await writeFile(
    join(work, "url-review.json"),
    JSON.stringify({ urls: [], selectedIds: null }),
  );
  await expect(main(args)).rejects.toThrow("completed URL choices");
  expect(renderClip).not.toHaveBeenCalled();
});

test("cuts the clean source before one caption render and keeps the original checkpoints", async () => {
  const { out, work, args } = await fixture();
  const branding = { ...standardPreset.branding, highlightColor: "#007744" };
  await writeFile(
    join(work, "preset.json"),
    JSON.stringify({ ...standardPreset, branding }),
  );
  await main([...args, "--remove-silence"]);
  expect(cutSpeechVideo).toHaveBeenCalledOnce();
  expect(renderClip).toHaveBeenCalledOnce();
  expect(vi.mocked(cutSpeechVideo).mock.invocationCallOrder[0]).toBeLessThan(
    vi.mocked(renderClip).mock.invocationCallOrder[0] ?? 0,
  );
  expect(vi.mocked(renderClip).mock.calls[0]?.[1]).toMatchObject({
    startFrame: 0,
    frames: 26,
    captionTopPercent: 20,
    branding,
  });
  expect(vi.mocked(renderClip).mock.calls[0]?.[3]).toMatchObject({
    container: "mp4",
    concurrency: 2,
  });
  expect(await readFile(join(out, "input - snappy.mp4"), "utf8")).toBe(
    "fixture rendered video",
  );
  const result = JSON.parse(
    await readFile(join(out, "input - snappy.json"), "utf8"),
  );
  expect(result).toMatchObject({
    normalization: { frameCount: 26 },
    edit: { inputFrames: 60, outputFrames: 26 },
    preset: { name: "standard", branding },
  });
  expect(result.words[0].end - result.words[0].start).toBeCloseTo(0.5);
  expect(await readFile(join(work, "source.mov"), "utf8")).toBe(
    "saved normalized video",
  );
  const savedWords = JSON.parse(
    await readFile(join(work, "transcript.json"), "utf8"),
  );
  expect(savedWords[0]).toEqual({ word: "Strapi", start: 0.5, end: 1 });
  expect(scanClip).not.toHaveBeenCalled();
  expect(openAiTranscriber).not.toHaveBeenCalled();
});

test("resumes with its saved preset and uses an explicit preset override", async () => {
  const { work, args, out } = await fixture();
  const branding = { ...standardPreset.branding, textColor: "#FFEEDD" };
  await writeFile(
    join(work, "preset.json"),
    JSON.stringify({ ...standardPreset, captions: { topPercent: 12 }, branding }),
  );
  await main(args);
  expect(vi.mocked(renderClip).mock.calls[0]?.[1]).toMatchObject({
    captionTopPercent: 12,
    branding,
  });
  await main([
    ...args.slice(0, 1),
    "--out",
    `${out}-again`,
    "--resume",
    work,
    "--preset",
    "standard",
  ]);
  expect(vi.mocked(renderClip).mock.calls[1]?.[1]).toMatchObject({
    captionTopPercent: 20,
    branding: standardPreset.branding,
  });
});

test("creates a unique default output folder when --out is omitted", async () => {
  const { input, work } = await fixture();
  await main([input, "--resume", work]);
  const output = vi.mocked(console.log).mock.calls.at(-1)?.[0] as string;
  expect(output).toMatch(/pipeline\/output\/[^/]+\/input\.mov$/);
  directories.push(dirname(output));
  expect(await readFile(output, "utf8")).toBe("fixture rendered video");
});

test("refuses saved blur timing that differs from the reconstructed cut", async () => {
  const { work, args } = await fixture();
  await writeFile(
    join(work, "coarse/metadata.json"),
    JSON.stringify({ firstFrame: 1, lastFrame: 59, sourceFrames: 59 }),
  );
  await expect(main(args)).rejects.toThrow("resumed trim timeline");
  expect(renderClip).not.toHaveBeenCalled();
});

test("protects an existing output during resume", async () => {
  const { out, args } = await fixture();
  await mkdir(out);
  await writeFile(join(out, "input.mov"), "keep this output");
  await expect(main(args)).rejects.toThrow("Output already exists");
  expect(await readFile(join(out, "input.mov"), "utf8")).toBe(
    "keep this output",
  );
  expect(renderClip).not.toHaveBeenCalled();
});

test("preserves a private normalized source before transcription fails", async () => {
  const { input, work, out } = await fixture();
  vi.mocked(normalizeClip).mockImplementationOnce(async (_input, output) => {
    await writeFile(output, "saved normalized video", { mode: 0o644 });
    return false;
  });
  await expect(
    main([input, "--out", out, "--transcript", join(work, "missing.json")]),
  ).rejects.toThrow();
  const kept = join(out, "input.work", "source.mov");
  expect(await readFile(kept, "utf8")).toBe("saved normalized video");
  expect((await stat(kept)).mode & 0o777).toBe(0o600);
  expect(openAiTranscriber).not.toHaveBeenCalled();
  expect(scanClip).not.toHaveBeenCalled();
});
