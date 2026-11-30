import {
  mkdir,
  mkdtemp,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";

const media = vi.hoisted(() => ({
  input: "",
  inputFrames: 180,
  outputFrames: 49,
}));

vi.mock("./media.js", async (original) => ({
  ...(await original<typeof import("./media.js")>()),
  probeClip: vi.fn(async (path: string) => {
    const frames =
      path === media.input ? media.inputFrames : media.outputFrames;
    return {
      video: {
        codec_type: "video",
        width: 1080,
        height: 1920,
        nb_frames: String(frames),
        duration: String(frames / 30),
        avg_frame_rate: "30/1",
        r_frame_rate: "30/1",
      },
      metadata: {
        width: 1080,
        height: 1920,
        duration: frames / 30,
        avgFrameRate: "30/1",
        rFrameRate: "30/1",
        vfrOrNon30: false,
      },
    };
  }),
  normalizeClip: vi.fn(() => {
    throw new Error("Unexpected normalization");
  }),
  run: vi.fn(() => {
    throw new Error("Unexpected media operation outside cutter");
  }),
}));
vi.mock("./speech-render.js", () => ({
  cutSpeechVideo: vi.fn(
    async (_input: string, output: string, plan: { outputFrames: number }) => {
      media.outputFrames = plan.outputFrames;
      await writeFile(output, "fixture snappy video", { mode: 0o600 });
    },
  ),
}));
vi.mock("./transcribe.js", async (original) => ({
  ...(await original<typeof import("./transcribe.js")>()),
  openAiTranscriber: vi.fn(() => {
    throw new Error("Unexpected transcription");
  }),
}));
vi.mock("./scan.js", () => ({
  scanClip: vi.fn(() => {
    throw new Error("Unexpected OCR");
  }),
}));
vi.mock("./render.js", () => ({
  renderClip: vi.fn(() => {
    throw new Error("Unexpected Remotion render");
  }),
}));

import { normalizeClip, probeClip } from "./media.js";
import { renderClip } from "./render.js";
import { scanClip } from "./scan.js";
import { cutSpeechVideo } from "./speech-render.js";
import { main } from "./tighten.js";
import { openAiTranscriber } from "./transcribe.js";

const directories: string[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  media.inputFrames = 180;
  media.outputFrames = 49;
  await Promise.all(
    directories.splice(0).map((path) => rm(path, { recursive: true })),
  );
});

async function fixture(extension = "mov") {
  const dir = await mkdtemp(join(tmpdir(), "video-tighten-test-"));
  directories.push(dir);
  const input = join(dir, `finished.${extension}`);
  const sidecar = join(dir, "finished.json");
  const out = join(dir, "new-output");
  const output = join(out, "finished - snappy.mp4");
  const reportPath = join(out, "finished - snappy.json");
  const work = join(out, "finished - snappy.work");
  const words = [
    { word: "Hello", start: 10.5, end: 11 },
    { word: "Strapi", start: 14, end: 14.4 },
  ];
  const report = {
    input: join(dir, "original-recording.mov"),
    output: input,
    metadata: {
      width: 1080,
      height: 1920,
      duration: 20,
      avgFrameRate: "30/1",
      rFrameRate: "30/1",
      vfrOrNon30: false,
    },
    normalization: { fps: 30, frameCount: 600 },
    trim: { start: 10, end: 16, flagged: false, reason: "Confirmed silence" },
    words,
    privacy: {
      status: "no findings",
      llm: "skipped",
      ocrSeconds: 12.3,
      findings: [],
    },
  };
  await writeFile(input, "original finished video");
  await writeFile(sidecar, JSON.stringify(report));
  media.input = input;
  vi.stubEnv("OPENAI_API_KEY", "");
  vi.stubGlobal(
    "fetch",
    vi.fn(() => {
      throw new Error("Unexpected API request");
    }),
  );
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  return {
    input,
    sidecar,
    out,
    output,
    reportPath,
    work,
    words,
    report,
    args: [input, "--out", out],
  };
}

test.each(["mov", "mp4"])(
  "tightens finished %s using saved words without another transcription or privacy pass",
  async (extension) => {
    const f = await fixture(extension);
    const originalSidecar = await readFile(f.sidecar, "utf8");
    await main(f.args);

    expect(cutSpeechVideo).toHaveBeenCalledOnce();
    expect(vi.mocked(cutSpeechVideo).mock.calls[0]?.[0]).toBe(f.input);
    expect(normalizeClip).not.toHaveBeenCalled();
    expect(openAiTranscriber).not.toHaveBeenCalled();
    expect(scanClip).not.toHaveBeenCalled();
    expect(renderClip).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(await readFile(f.input, "utf8")).toBe("original finished video");
    expect(await readFile(f.sidecar, "utf8")).toBe(originalSidecar);
    expect(await readFile(f.output, "utf8")).toBe("fixture snappy video");
    expect((await stat(f.work)).mode & 0o777).toBe(0o700);

    const result = JSON.parse(await readFile(f.reportPath, "utf8"));
    expect(result).toMatchObject({
      input: f.report.input,
      output: f.output,
      sourceOutput: f.input,
      normalization: { fps: 30, frameCount: 49 },
      trim: { start: 0, end: 49 / 30 },
      edit: { inputFrames: 180, outputFrames: 49, removedFrames: 131 },
      privacy: { status: "no findings" },
    });
    expect(result.words.map(({ word }: { word: string }) => word)).toEqual([
      "Hello",
      "Strapi",
    ]);
    expect(result.words[0].start).toBeCloseTo(1 / 6, 6);
    expect(result.words[1].start).toBeCloseTo(31 / 30, 6);
    result.words.forEach((word: { start: number; end: number }, i: number) => {
      const original = f.words[i];
      if (!original) throw new Error("Unexpected extra word");
      expect(word.end - word.start).toBeCloseTo(
        original.end - original.start,
        6,
      );
      expect(word.start).toBeGreaterThanOrEqual(0);
      expect(word.end).toBeLessThanOrEqual(result.trim.end);
    });
  },
);

test("passes explicit pause and padding settings to the edit plan", async () => {
  const f = await fixture();
  await main([
    ...f.args,
    "--pause-threshold",
    "5",
    "--padding-before",
    "0.1",
    "--padding-after",
    "0.1",
  ]);
  const result = JSON.parse(await readFile(f.reportPath, "utf8"));
  expect(result.edit.settings).toEqual({
    pauseThreshold: 5,
    prePadding: 0.1,
    postPadding: 0.1,
  });
  // The three-second internal gap is retained under a five-second threshold.
  expect(result.edit.segments).toHaveLength(1);
  expect(result.edit.outputFrames).toBe(123);
});

test.each(["mp4", "json"])(
  "protects an existing snappy %s output before rendering",
  async (extension) => {
    const f = await fixture();
    await mkdir(f.out);
    const protectedPath = join(f.out, `finished - snappy.${extension}`);
    await writeFile(protectedPath, "keep this output");
    await expect(main(f.args)).rejects.toThrow(/already exists/i);
    expect(await readFile(protectedPath, "utf8")).toBe("keep this output");
    expect(cutSpeechVideo).not.toHaveBeenCalled();
  },
);

test("rejects a sidecar whose output belongs to a different finished video", async () => {
  const f = await fixture();
  await writeFile(
    f.sidecar,
    JSON.stringify({ ...f.report, output: join(f.out, "unrelated.mov") }),
  );
  await expect(main(f.args)).rejects.toThrow(/sidecar|different|output/i);
  expect(probeClip).not.toHaveBeenCalled();
  expect(cutSpeechVideo).not.toHaveBeenCalled();
  expect(await readFile(f.input, "utf8")).toBe("original finished video");
});

test("rejects finished media whose frame count differs from the saved trim", async () => {
  const f = await fixture();
  media.inputFrames = 181;
  await expect(main(f.args)).rejects.toThrow(/frame|duration|timeline/i);
  expect(cutSpeechVideo).not.toHaveBeenCalled();
});

test.each([
  undefined,
  { findings: [] },
  { status: "unknown", findings: [] },
  {
    status: "findings",
    findings: [{ reason: "email", startSeconds: 0.5, endSeconds: 6.5 }],
  },
])(
  "rejects an invalid or missing source privacy report %# before cutting",
  async (privacy) => {
    const f = await fixture();
    await writeFile(f.sidecar, JSON.stringify({ ...f.report, privacy }));
    await expect(main(f.args)).rejects.toThrow("valid privacy report");
    expect(cutSpeechVideo).not.toHaveBeenCalled();
    expect(await readFile(f.input, "utf8")).toBe("original finished video");
  },
);

test("splits a privacy span across removed silence and preserves incomplete scan status", async () => {
  const f = await fixture();
  await writeFile(
    f.sidecar,
    JSON.stringify({
      ...f.report,
      privacy: {
        status: "not scanned",
        reason: "low OCR confidence",
        llm: "skipped",
        // Privacy summaries use finished-video time, unlike source-relative words.
        findings: [{ reason: "email", startSeconds: 0.5, endSeconds: 4.4 }],
      },
    }),
  );
  await main(f.args);
  const result = JSON.parse(await readFile(f.reportPath, "utf8"));
  expect(result.privacy).toMatchObject({
    status: "not scanned",
    reason: "low OCR confidence",
    llm: "skipped",
    findings: [
      { reason: "email", startSeconds: 5 / 30, endSeconds: 26 / 30 },
      { reason: "email", startSeconds: 26 / 30, endSeconds: 43 / 30 },
    ],
  });
});
