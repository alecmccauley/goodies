import { expect, test } from "vitest";
import { detect, parseOcr, redact, type Sample, track } from "./privacy.js";
import { fixtureReviewer, openAiReviewer, reviewText } from "./review.js";
import { scanClip } from "./scan.js";

const email = "test@example.com";
const row: Sample["rows"][number] = {
  text: email,
  score: 0.99,
  box: [20, 30, 200, 60],
};
const sample = (frame: number, rows = [row]): Sample => ({ frame, rows });

test("validates OCR coverage, confidence and bounds", () => {
  // The first PP-OCRv4 result from the synthetic OCR fixture.
  const recorded =
    '[{"frame":0,"rows":[{"text":"test@example.com","score":0.999718189239502,"box":[93.0,286.0,816.0,354.0]}]}]';
  expect(parseOcr(JSON.parse(recorded), [0])).toMatchObject([
    { rows: [{ text: email }] },
  ]);
  expect(() => parseOcr([sample(1)], [0])).toThrow();
  expect(() => parseOcr([sample(0, [{ ...row, score: -1 }])], [0])).toThrow();
  expect(() =>
    parseOcr([sample(0, [{ ...row, box: [20, 30, 1081, 60] }])], [0]),
  ).toThrow();
});

test.each([
  email,
  "CONTACT+demo@EXAMPLE.CO.UK",
  "Owner: first.last@example.ca",
])("detects email address in %s", (text) => {
  expect(detect(text)).toBe("email");
});

test.each([
  "+1 (416) 555-0100",
  "+44 20 7946 0958",
  "sk_live_example",
  "https://example.com/path",
  "https://example.app/path",
  "example.com",
  "sk-FAKEEXAMPLE",
  "github_pat_example",
  "ghp_example",
  "AKIAEXAMPLE",
  "xoxb-example",
  "whsec_example",
  "eyJexample.eyJexample.signature",
  "a1B2c3D4e5F678901234567890ABcd",
  "example/feature-video-privacy",
  "d0345bcfd123cd9ed404d809c017bf4f79047548",
  "timestamp 1732464000",
  "this.app.listen",
  "self.dev.settings",
  "README.md",
  "version 1.2.3456",
  "ordinary prose with a few words",
])("ignores %s", (text) => {
  expect(detect(text)).toBeUndefined();
});

test("only email rows create blur findings when text review is disabled", () => {
  const texts = [
    email,
    "https://example.com/private",
    "+1 (416) 555-0100",
    "sk_live_example",
  ];
  const findings = track(
    [
      sample(
        0,
        texts.map((text) => ({ ...row, text })),
      ),
    ],
    0,
    30,
    new Set(),
  );
  expect(findings.map(({ reason }) => reason)).toEqual(["email"]);
});

test("retains broad redaction for outbound reviewer text independently of blur scope", () => {
  expect(redact(`${email} https://example.com/private sk_live_example`)).toBe(
    "[redacted] [redacted] [redacted]",
  );
});

test("links overlapping OCR spellings and holds lone hits locally", () => {
  const samples = [
    sample(12),
    sample(13, [{ ...row, text: "tesl@example.com", box: [20, 30, 230, 60] }]),
  ];
  const findings = track(samples, 0, 40, new Set());
  expect(findings).toHaveLength(1);
  expect(findings[0]?.end).toBe(22);
  expect(findings[0]?.boxes[9]).toEqual([0, 25, 227, 65]);
  expect(track([sample(12)], 0, 40, new Set())[0]?.boxes[9]).toEqual([
    0, 25, 227, 65,
  ]);
});

test("does not expand a selected URL into a neighboring unselected URL", () => {
  const selected = {
    ...row,
    text: "first.example.com",
    box: [20, 30, 200, 60] as const,
  };
  const neighbor = {
    ...row,
    text: "second.example.com",
    box: [204, 30, 400, 60] as const,
  };
  const findings = track(
    [
      sample(12, [
        { ...selected, box: [...selected.box] },
        { ...neighbor, box: [...neighbor.box] },
      ]),
    ],
    0,
    40,
    new Set([selected.text]),
  );
  expect(findings).toHaveLength(1);
  expect(findings[0]?.reason).toBe("selected URL");
  expect(findings[0]?.boxes[9]).toEqual(selected.box);
});

test("ignores isolated OCR noise but flags low-confidence contacts", async () => {
  const rows = [
    ...Array.from({ length: 5 }, () => ({
      ...row,
      text: "ordinary",
      score: 0.98,
    })),
    { ...row, text: "faint fragment", score: 0.5 },
  ];
  const scan = (extra: typeof rows) =>
    scanClip("fixture", "unused", 0, 1, async () => [
      sample(0, [...rows, ...extra]),
    ]);
  expect((await scan([])).reason).toBeUndefined();
  expect((await scan([{ ...row, score: 0.5 }])).reason).toBe(
    "low OCR confidence",
  );
});

test("keeps matched reviewer findings when another span is missing", async () => {
  await expect(
    reviewText(
      ["Alice"],
      fixtureReviewer([
        { span: "Alice", reason: "name" },
        { span: "Bob", reason: "name" },
      ]),
    ),
  ).resolves.toMatchObject({ llm: "partial", flagged: new Set(["Alice"]) });
});

test("passes deduplicated redacted OCR lines and maps spans back", async () => {
  const lines = [
    `Owner Alice Example ${email}`,
    `Owner Alice Example ${email}`,
  ];
  const review = fixtureReviewer([{ span: "Alice Example", reason: "name" }]);
  expect(
    await reviewText(lines, async (sent) => {
      expect(sent).toEqual(["Owner Alice Example [redacted]"]);
      return review(sent);
    }),
  ).toMatchObject({ llm: "reviewed", flagged: new Set([lines[0]]) });
  expect(
    await reviewText(lines, async () => {
      throw new Error();
    }),
  ).toMatchObject({ llm: "failed" });
});

test("interpolates gaps, pads and holds tracks on the source timeline", () => {
  const frames = parseOcr(
    [sample(12), sample(14, [{ ...row, box: [24, 30, 204, 60] }])],
    [12, 14],
  );
  const [finding] = track(frames, 0, 40, new Set());
  expect(finding?.start).toBe(3);
  expect(finding?.boxes[13 - finding.start]).toEqual([0, 25, 229, 65]);
});

test("keeps fast-moving emails localized between two-fps observations", () => {
  const frames = parseOcr(
    [sample(0), sample(15, [{ ...row, box: [20, 300, 200, 330] }])],
    [0, 15],
  );
  const findings = track(frames, 0, 29, new Set());
  expect(findings).toHaveLength(1);
  const finding = findings[0];
  expect(finding).toMatchObject({ reason: "email", start: 0, end: 24 });
  expect(finding?.boxes).toHaveLength(25);
  expect(finding?.boxes[0]).toEqual([0, 25, 227, 65]);
  expect(finding?.boxes[7]).toEqual([0, 151, 227, 191]);
  expect(finding?.boxes[15]).toEqual([0, 295, 227, 335]);
  expect(finding?.boxes[24]).toEqual([0, 295, 227, 335]);
  expect(
    finding?.boxes.every(
      ([left, top, right, bottom]) =>
        left === 0 && right === 227 && bottom - top <= 40,
    ),
  ).toBe(true);
});

test("keeps a moving selected URL local instead of hiding unselected content", () => {
  const text = "https://example.com/chosen";
  const observations = [
    sample(0, [{ ...row, text }]),
    sample(15, [{ ...row, text, box: [20, 300, 200, 330] }]),
  ];
  const findings = track(observations, 0, 29, new Set([text]));
  expect(findings).toHaveLength(1);
  const finding = findings[0];
  expect(finding?.reason).toBe("selected URL");
  expect(finding?.boxes[0]).toEqual([20, 30, 200, 60]);
  expect(finding?.boxes[7]).toEqual([20, 156, 200, 186]);
  expect(finding?.boxes[15]).toEqual([20, 300, 200, 330]);
  expect(
    finding?.boxes.every(([left, , right]) => left === 20 && right === 200),
  ).toBe(true);
});

test("keeps isolated email findings on the two-fps scan without rescanning", async () => {
  const calls: number[][] = [];
  const report = await scanClip(
    "fixture",
    "unused",
    15,
    60,
    async (_input, _dir, frames) => {
      calls.push(frames);
      return frames.map((frame) => sample(frame, frame === 30 ? [row] : []));
    },
  );
  expect(calls).toEqual([[15, 30, 45, 60, 74]]);
  expect(report).toMatchObject({
    reason: undefined,
    findings: [{ reason: "email" }],
  });
});

test("low confidence alone makes the scan incomplete", async () => {
  const report = await scanClip("fixture", "unused", 0, 1, async () => [
    sample(0, [{ ...row, text: "uncertain", score: 0.5 }]),
  ]);
  expect(report).toMatchObject({ reason: "low OCR confidence", findings: [] });
});

test("sends a stateless Responses request and reads the structured message", async () => {
  const match = { span: "Alice", reason: "name" };
  const reviewer = openAiReviewer(
    "fixture",
    "gpt-5.4-mini",
    async (url, init) => {
      expect(url).toBe("https://api.openai.com/v1/responses");
      expect(JSON.parse(String(init?.body))).toMatchObject({
        input: '["Alice"]',
        model: "gpt-5.4-mini",
        reasoning: { effort: "none" },
        store: false,
        max_output_tokens: 1024,
        text: {
          format: {
            type: "json_schema",
            strict: true,
            name: "privacy_findings",
          },
        },
      });
      return Response.json({
        status: "completed",
        output: [
          { type: "reasoning" },
          {
            type: "message",
            role: "assistant",
            content: [
              {
                type: "output_text",
                text: JSON.stringify({ findings: [match] }),
              },
            ],
          },
        ],
      });
    },
  );
  await expect(reviewer(["Alice"])).resolves.toEqual([match]);
});

test.each([
  { status: "incomplete", incomplete_details: { reason: "max_output_tokens" } },
  {
    status: "completed",
    output: [
      { type: "message", role: "assistant", content: [{ type: "refusal" }] },
    ],
  },
  {
    status: "completed",
    output: [
      {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: "invalid JSON" }],
      },
    ],
  },
])("marks a non-result as failed", async (body) => {
  let options: Record<string, unknown> | undefined;
  const request: typeof fetch = async (_url, init) => {
    options = JSON.parse(String(init?.body));
    return Response.json(body);
  };
  await expect(
    reviewText(["Alice"], openAiReviewer("fixture", "override", request)),
  ).resolves.toMatchObject({ llm: "failed" });
  expect(options).toMatchObject({ model: "override" });
  expect(options).not.toHaveProperty("reasoning");
});

test("surfaces a bounded redacted API error", async () => {
  const request: typeof fetch = async () =>
    Response.json(
      { error: { message: "Invalid fixture-secret and sk-demo***." } },
      { status: 401 },
    );
  await expect(
    reviewText(
      ["Alice"],
      openAiReviewer("fixture-secret", "override", request),
    ),
  ).resolves.toMatchObject({
    llm: "failed",
    error:
      "OpenAI text review failed (HTTP 401): Invalid [redacted] and [redacted]",
  });
  await expect(reviewText(["Alice"])).resolves.toMatchObject({
    llm: "skipped",
  });
});
