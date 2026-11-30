import { expect, it } from "vitest";
import { activeCaption, captionGroups, planTrim, wordActive } from "./core.js";
import { parseProbe, videoFrameCount } from "./media.js";
import { openAiWords, parseWords } from "./transcribe.js";

const terminalSilence = `[silencedetect @ 0x7f65d8003e00] silence_start: 1.999958
[silencedetect @ 0x7f65d8003e00] silence_end: 3.008 | silence_duration: 1.008042`;
const leadingSilence = "silence_start: 0\nsilence_end: 0.9";
const word = { word: "test", start: 1, end: 2 };
const video = {
  codec_type: "video",
  width: 1080,
  height: 1920,
  avg_frame_rate: "30/1",
  r_frame_rate: "30/1",
};
const probe = (stream: typeof video) =>
  JSON.stringify({
    streams: [stream, { codec_type: "audio" }],
    format: { duration: "3" },
  });

it.each([
  ["30/1", "30/1", false],
  ["30000/1001", "30000/1001", true],
  ["24/1", "30/1", true],
] as const)("accepts average %s and nominal %s", (avg, nominal, vfrOrNon30) => {
  const { metadata } = parseProbe(
    probe({ ...video, avg_frame_rate: avg, r_frame_rate: nominal }),
  );
  expect(metadata).toMatchObject({
    avgFrameRate: avg,
    rFrameRate: nominal,
    vfrOrNon30,
  });
});

it.each([
  [[{ ...video, width: 1920 }], "3", "1080x1920"],
  [[{ ...video, side_data_list: [{ rotation: 90 }] }], "3", "rotation"],
  [[video], "3", "audio track"],
  [[{ codec_type: "audio" }], "3", "video track"],
  [[video, { codec_type: "audio" }], "N/A", "duration"],
] as const)("rejects invalid source %#", (streams, duration, error) => {
  expect(() =>
    parseProbe(JSON.stringify({ streams, format: { duration } })),
  ).toThrow(error);
});

it("uses stream length even if container audio runs longer", () => {
  expect(videoFrameCount({ nb_frames: "75", duration: "2.5" })).toBe(75);
  expect(videoFrameCount({ duration: "2.5" })).toBe(75);
  expect(() => videoFrameCount({})).toThrow("video stream length");
});

it.each([
  ["clean tail", [word], terminalSilence, 3, 0, 2.5, false],
  ["long silent tail", [word], "silence_start: 2.1", 5, 0, 5, true],
  ["speech to end", [word], "", 2, 0, 2, false],
  ["transcript past source", [word], "", 1.5, 0, 1.5, true],
  ["short tail need not be silent", [word], "", 2.5, 0, 2.5, false],
  ["zero-length speech", [{ ...word, end: 1 }], "", 1.5, 0, 1.5, false],
  ["no speech", [], "silence_start: 0", 3, 0, 3, true],
  [
    "leading silence",
    [word],
    `${leadingSilence}\n${terminalSilence}`,
    3,
    0.5,
    2.5,
    false,
  ],
  ["unconfirmed tail", [word], "", 3, 0, 3, true],
  [
    "audio resumes",
    [word],
    terminalSilence.replace("end: 3.008", "end: 2.6"),
    3,
    0,
    3,
    true,
  ],
] as const)("%s", (_name, words, silence, duration, start, end, flagged) => {
  expect(planTrim(words, silence, duration)).toMatchObject({
    start,
    end,
    flagged,
  });
});

it("starts a fresh group after four words or a pause", () => {
  const words = Array.from({ length: 5 }, (_, i) => ({
    ...word,
    start: i / 4,
    end: (i + 1) / 4,
  }));
  expect(
    captionGroups([...words, { ...word, start: 2, end: 3 }]).map(
      (group) => group.length,
    ),
  ).toEqual([4, 1, 1]);
});

it("requests Whisper word timing and reads the documented verbose shape offline", async () => {
  const response = {
    task: "transcribe",
    language: "english",
    duration: 0.5,
    text: "Hello.",
    words: [{ word: "Hello", start: 0, end: 0.5 }],
  };
  await expect(
    openAiWords(new Blob(["audio"]), "fixture", async (_url, init) => {
      expect(init?.body).toBeInstanceOf(FormData);
      const form = init?.body as FormData;
      expect(form.get("model")).toBe("whisper-1");
      expect(form.get("response_format")).toBe("verbose_json");
      expect(form.get("timestamp_granularities[]")).toBe("word");
      return Response.json(response);
    }),
  ).resolves.toEqual(response.words);
});

it("holds a group through a short gap and shows a zero-length word for a frame", () => {
  const zero = { word: "Now", start: 2.3, end: 2.3 };
  const groups = [[word], [zero]];
  expect(activeCaption(groups, 68)).toEqual([word]);
  expect(activeCaption(groups, 69)).toEqual([zero]);
  expect(wordActive(zero, 69)).toBe(true);
  expect(wordActive(zero, 70)).toBe(false);
  expect(activeCaption(groups, 84)).toBeUndefined();
});

it.each(
  [
    {},
    [null],
    [{ ...word, word: " " }],
    [{ ...word, start: -1 }],
    [{ ...word, end: 0 }],
    [{ ...word, end: Infinity }],
    [{ ...word, end: "2" }],
  ].map((value) => [value]),
)("rejects malformed transcript %#", (invalid) => {
  expect(() => parseWords(invalid)).toThrow("valid start and end times");
});

it("reports API error details with credentials redacted", async () => {
  const reply: typeof fetch = async () =>
    Response.json(
      { error: { message: "Incorrect key sk-demo***123; token fixture-key." } },
      { status: 401 },
    );
  await expect(openAiWords(new Blob(), "fixture-key", reply)).rejects.toThrow(
    "HTTP 401): Incorrect key [redacted]; token [redacted].",
  );
});
