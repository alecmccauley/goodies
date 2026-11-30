import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { planSpeechEdit, retimeWords } from "./speech-edit.js";
import { fixtureTranscriber, openAiWords } from "./transcribe.js";
import {
  correctWords,
  defaultVocabulary as publicVocabulary,
  parseVocabulary,
  vocabularyPrompt,
} from "./vocabulary.js";

// Fictional names exercise custom dictionaries without shipping a personal glossary.
const defaultVocabulary = parseVocabulary({
  terms: [...publicVocabulary.terms, "Bright Shift Learning", "Riley", "Acme Studio", "Workshop", "ThinkCentre", "Grok Bot", "Example Studios", "ExampleApp"],
  corrections: {...publicVocabulary.corrections, "bright ship learning": "Bright Shift Learning", Rylee: "Riley", "Acme Studdio": "Acme Studio"},
});

test("corrects complete names and possessives without changing timing or punctuation", () => {
  const words = [
    "Strappy",
    "“STRAPPY,”",
    "strappy’s.",
    "strappy.com",
    "Strappyish",
    "strapi",
  ].map((word, i) => ({ word, start: i, end: i + 0.5 }));
  const result = correctWords(words, defaultVocabulary);
  expect(result.map(({ word }) => word)).toEqual([
    "Strapi",
    "“Strapi,”",
    "Strapi’s.",
    "strappy.com",
    "Strappyish",
    "Strapi",
  ]);
  expect(result.map(({ start, end }) => [start, end])).toEqual(
    words.map(({ start, end }) => [start, end]),
  );
  expect(words[0]?.word).toBe("Strappy");
});

test("uses custom canonical terms and literal aliases without replacing substrings", () => {
  const vocabulary = parseVocabulary({
    terms: ["Next.js", "Example Studios", "C++"],
    corrections: { nextjs: "Next.js" },
  });
  const words = ["Nextjs!", "next.js", "C++?", "nextjs.net", "Strappy"].map(
    (word) => ({ word, start: 0, end: 1 }),
  );
  expect(correctWords(words, vocabulary).map(({ word }) => word)).toEqual([
    "Next.js!",
    "Next.js",
    "C++?",
    "nextjs.net",
    "Strappy",
  ]);
  expect(vocabularyPrompt(vocabulary)).toBe("Next.js, Example Studios, C++");
  expect(
    vocabularyPrompt({ terms: [], corrections: { Strappy: "Strapi" } }),
  ).toBe("Strapi");
});

test("corrects complete named phrases while preserving word timing and outer punctuation", () => {
  const words = ["“bright", "ship", "learning’s,”", "and", "strappy"].map(
    (word, i) => ({ word, start: i / 2, end: (i + 1) / 2 }),
  );
  const result = correctWords(words, defaultVocabulary);
  expect(result.map(({ word }) => word)).toEqual([
    "“Bright",
    "Shift",
    "Learning’s,”",
    "and",
    "Strapi",
  ]);
  expect(result.map(({ start, end }) => [start, end])).toEqual(
    words.map(({ start, end }) => [start, end]),
  );
  expect(words[1]?.word).toBe("ship");
});

test("canonicalizes multiword terms and accepts equal-length explicit phrase corrections", () => {
  const vocabulary = parseVocabulary({
    terms: ["Example Studios"],
    corrections: { "bright ship learning": "Bright Shift Learning" },
  });
  const words = "example studios bright ship learning"
    .split(" ")
    .map((word, i) => ({ word, start: i, end: i + 0.5 }));
  expect(correctWords(words, vocabulary).map(({ word }) => word)).toEqual([
    "Example",
    "Studios",
    "Bright",
    "Shift",
    "Learning",
  ]);
});

test.each([
  ["ci/cd", "CI/CD"],
  ["“ci-cd,”", "“CI/CD,”"],
  ["CICD", "CI/CD"],
  ["ci cd", "CI/CD"],
  ["ci / cd!", "CI/CD!"],
  ["ci/ cd", "CI/CD"],
  ["ci /cd", "CI/CD"],
])(
  "normalizes explicit acronym form %s into one record spanning all source words",
  (input, expected) => {
    const words = input
      .split(" ")
      .map((word, i) => ({ word, start: i, end: i + 0.5 }));
    const result = correctWords(words, defaultVocabulary);
    expect(result).toEqual([
      { word: expected, start: 0, end: words.at(-1)?.end ?? 0 },
    ]);
  },
);

test("does not rewrite unrelated words, ambiguous speech, substrings or phrases across breaks", () => {
  for (const text of [
    "next ship arrives",
    "ship nursing",
    "next shift starts",
    "See I see",
    "ci/cd.example",
    "next. ship nursing",
    "bright shift learningish",
  ]) {
    const words = text
      .split(" ")
      .map((word, i) => ({ word, start: i, end: i + 0.5 }));
    expect(correctWords(words, defaultVocabulary)).toEqual(words);
  }
  const paused = [
    { word: "next", start: 0, end: 0.3 },
    { word: "ship", start: 5, end: 5.3 },
    { word: "nursing", start: 5.3, end: 6 },
  ];
  expect(correctWords(paused, defaultVocabulary)).toEqual(paused);
});

test.each([
  ["Cloud Code", "Claude Code"],
  ["Cloud Design", "Claude Design"],
  ["CLAWD Code", "Claude Code"],
  ["CLAWD Design", "Claude Design"],
  ["Cloud AI", "Claude AI"],
  ["CLAWD AI", "Claude AI"],
  ["AI assistant Cloud", "AI assistant Claude"],
  ["AI assistant CLAWD", "AI assistant Claude"],
  ["ask Cloud", "ask Claude"],
  ["ask CLAWD", "ask Claude"],
  ["Rylee", "Riley"],
  ["Acme Studdio", "Acme Studio"],
  ["Next js", "Next.js"],
  ["Next JS", "Next.js"],
  ["Nextjs", "Next.js"],
  ["NextJS", "Next.js"],
  ["LightSail", "Lightsail"],
  ["One password", "1Password"],
  ["Onepassword", "1Password"],
  ["HookDeck", "Hookdeck"],
  ["CloudFlare", "Cloudflare"],
  ["cloud formation", "CloudFormation"],
  ["cloudformation", "CloudFormation"],
  ["CICD", "CI/CD"],
  ["resend email service", "Resend email service"],
  ["recent email service", "Resend email service"],
  ["email service recent", "email service Resend"],
  ["email service resend", "email service Resend"],
  ["using recent for email", "using Resend for email"],
  ["using resend for email", "using Resend for email"],
  ["p m p m auto repos", "pnpm monorepos"],
])("corrects the requested spelling %s to %s", (input, expected) => {
  const words = input.split(" ").map((word, i) => ({
    word,
    start: i * 0.25,
    end: (i + 1) * 0.25,
  }));
  const result = correctWords(words, defaultVocabulary);
  expect(result.map(({ word }) => word).join(" ")).toBe(expected);
  expect(result[0]?.start).toBe(words[0]?.start);
  expect(result.at(-1)?.end).toBe(words.at(-1)?.end);
  expect(correctWords(result, defaultVocabulary)).toEqual(result);
});

test("context phrases retain complete canonical product names and are idempotent", () => {
  for (const [input, expected] of [
    ["ask cloud code", "ask Claude Code"],
    ["ask clawd design", "ask Claude Design"],
    ["AI assistant cloud code", "AI assistant Claude Code"],
  ] as const) {
    const words = input.split(" ").map((word, i) => ({
      word,
      start: i * 0.25,
      end: (i + 1) * 0.25,
    }));
    const result = correctWords(words, defaultVocabulary);
    expect(result.map(({ word }) => word).join(" ")).toBe(expected);
    expect(correctWords(result, defaultVocabulary)).toEqual(result);
    expect(result.map(({ start, end }) => [start, end])).toEqual(
      words.map(({ start, end }) => [start, end]),
    );
  }
});

test("preserves every protected correct name and its word timings", () => {
  for (const name of [
    "Bright Shift Learning",
    "Workshop",
    "ThinkCentre",
    "Mergify",
    "OpenTofu",
    "Tailscale",
    "Linear",
    "Codex",
    "Strapi",
    "Vercel",
    "Grok Bot",
    "Example Studios",
    "ExampleApp",
  ]) {
    expect(defaultVocabulary.terms).toContain(name);
    const words = name.split(" ").map((word, i) => ({
      word,
      start: i * 0.25,
      end: (i + 1) * 0.25,
    }));
    expect(correctWords(words, defaultVocabulary)).toEqual(words);
  }
});

test("leaves ordinary cloud, recent and resend language and ambiguous standalone names unchanged", () => {
  for (const text of [
    "Cloud services host our application",
    "cloud costs increased recently",
    "please resend the recent report",
    "recent API changes need review",
    "the recent email arrived yesterday",
    "resend this email tomorrow",
    "Cloud",
    "CLAWD",
    "recent",
    "resend",
  ]) {
    const words = text.split(" ").map((word, i) => ({
      word,
      start: i * 0.25,
      end: (i + 1) * 0.25,
    }));
    expect(correctWords(words, defaultVocabulary)).toEqual(words);
  }
  expect(defaultVocabulary.terms).not.toContain("Resend");
  expect(defaultVocabulary.corrections).not.toHaveProperty("recent");
  expect(defaultVocabulary.corrections).not.toHaveProperty("resend");
  expect(defaultVocabulary.corrections).not.toHaveProperty("Cloud");
  expect(defaultVocabulary.corrections).not.toHaveProperty("CLAWD");
});

test("uses explicit source groups for pnpm monorepos without losing any speech during silence removal", () => {
  const words = [
    { word: "Use", start: 0.2, end: 0.4 },
    { word: "“p", start: 0.5, end: 0.6 },
    { word: "m", start: 0.6, end: 0.8 },
    { word: "p", start: 0.8, end: 1 },
    { word: "m", start: 1, end: 1.2 },
    { word: "auto", start: 1.3, end: 1.5 },
    { word: "repos,”", start: 1.5, end: 1.8 },
    { word: "today.", start: 4, end: 4.5 },
  ];
  const original = structuredClone(words);
  const result = correctWords(words, defaultVocabulary);
  expect(result).toEqual([
    words[0],
    { word: "“pnpm", start: 0.5, end: 1.2 },
    { word: "monorepos,”", start: 1.3, end: 1.8 },
    words.at(-1),
  ]);
  expect(words).toEqual(original);
  const plan = planSpeechEdit(result, 0, 180);
  expect(plan.segments).toHaveLength(2);
  expect(plan.removedFrames).toBeGreaterThan(0);
  expect(plan).toEqual(planSpeechEdit(words, 0, 180));
  expect(retimeWords(words, plan, 0)).toHaveLength(words.length);
  const retimed = retimeWords(result, plan, 0);
  expect(retimed.map(({ word }) => word)).toEqual(
    result.map(({ word }) => word),
  );
  expect(retimed.map(({ start, end }) => end - start)).toEqual([
    expect.closeTo(0.2),
    expect.closeTo(0.7),
    expect.closeTo(0.5),
    expect.closeTo(0.5),
  ]);
});

test("merges literal aliases with punctuation and possessives but never across a sentence or pause", () => {
  const vocabulary = parseVocabulary({
    terms: ["Next.js"],
    corrections: { "Next js": "Next.js" },
  });
  expect(
    correctWords(
      [
        { word: "“Next", start: 1, end: 1.2 },
        { word: "JS’s,”", start: 1.2, end: 1.6 },
      ],
      vocabulary,
    ),
  ).toEqual([{ word: "“Next.js’s,”", start: 1, end: 1.6 }]);
  for (const words of [
    [
      { word: "Next.", start: 1, end: 1.2 },
      { word: "js", start: 1.2, end: 1.6 },
    ],
    [
      { word: "Next", start: 1, end: 1.2 },
      { word: "js", start: 3, end: 3.4 },
    ],
  ])
    expect(correctWords(words, vocabulary)).toEqual(words);
});

test.each([
  null,
  [],
  { terms: [""], corrections: {} },
  { terms: [42], corrections: {} },
  { terms: ["two\nlines"], corrections: {} },
  { terms: [], corrections: [] },
  { terms: [], corrections: { Strappy: "two words" } },
  { terms: [], corrections: { "bright ship learning": "Bright Learning" } },
  { terms: [], corrections: { "bright\nship learning": "Bright Shift Learning" } },
  { terms: [], corrections: { Strappy: 42 } },
  { terms: [], corrections: { Strappy: "Strapi", STRAPPY: "Other" } },
  {
    terms: [],
    corrections: {
      "p m p m auto repos": { replacement: "pnpm monorepos" },
    },
  },
  ...[
    [4, 1],
    [0, 6],
    [3.5, 2.5],
    [4, 1, 1],
    [4, "2"],
  ].map((sourceWords) => ({
    terms: [],
    corrections: {
      "p m p m auto repos": { replacement: "pnpm monorepos", sourceWords },
    },
  })),
])("rejects malformed vocabulary %#", (value) => {
  expect(() => parseVocabulary(value)).toThrow("vocabulary");
});

test("empty vocabulary disables hints and deterministic corrections", () => {
  const vocabulary = parseVocabulary({ terms: [], corrections: {} });
  expect(vocabularyPrompt(vocabulary)).toBe("");
  const words = [{ word: "Strappy", start: 0, end: 1 }];
  expect(correctWords(words, vocabulary)).toEqual(words);
});

test("sends canonical vocabulary in the transcription request and corrects returned words", async () => {
  const words = [{ word: "Strappy.", start: 1, end: 1.5 }];
  const result = await openAiWords(
    new Blob(["audio"]),
    "fixture",
    async (_url, init) => {
      const form = init?.body as FormData;
      const prompt = String(form.get("prompt"));
      for (const term of [
        "Strapi",
        "Bright Shift Learning",
        "CI/CD",
        "pnpm monorepos",
      ])
        expect(prompt).toContain(term);
      expect(prompt).not.toContain("[object Object]");
      expect(form.get("timestamp_granularities[]")).toBe("word");
      return Response.json({ words });
    },
    defaultVocabulary,
  );
  expect(result).toEqual([{ word: "Strapi.", start: 1, end: 1.5 }]);
});

test("applies the same default correction to fixture transcripts", async () => {
  const dir = await mkdtemp(join(tmpdir(), "video-vocabulary-"));
  try {
    const path = join(dir, "words.json");
    await writeFile(
      path,
      JSON.stringify([{ word: "Strappy", start: 1, end: 2 }]),
    );
    expect(await fixtureTranscriber(path)("unused")).toEqual([
      { word: "Strapi", start: 1, end: 2 },
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
