import { expect, test } from "vitest";
import type { Sample } from "./privacy.js";
import { collectUrlCandidates, selectedUrlRows } from "./url-review.js";

const sample = (frame: number, texts: string[]): Sample => ({
  frame,
  rows: texts.map((text) => ({ text, score: 0.99, box: [0, 0, 100, 50] })),
});

test("collects explicit and bare URLs while stripping sentence punctuation", () => {
  const candidates = collectUrlCandidates([
    sample(30, [
      "See (https://example.com/path), www.example.org/help!",
      "Open docs.example.dev/setup; then example.co.uk?view=1.",
      "Balanced https://example.com/a(b) and https://example.com/a(b)).",
    ]),
  ]);
  expect(candidates.map(({ url }) => url)).toEqual([
    "docs.example.dev/setup",
    "example.co.uk?view=1",
    "https://example.com/a(b)",
    "https://example.com/path",
    "www.example.org/help",
  ]);
  expect(
    candidates.every(
      ({ firstSeconds, lastSeconds }) =>
        firstSeconds === 1 && lastSeconds === 1,
    ),
  ).toBe(true);
});

test("deduplicates exact URLs and records all source frames and matching rows", () => {
  const first = "Docs https://example.com/docs.";
  const second = "Open https://example.com/docs now";
  const candidates = collectUrlCandidates([
    sample(90, [second, second]),
    sample(15, [first]),
    sample(0, ["https://z.example.com"]),
  ]);
  expect(candidates).toEqual([
    {
      id: 1,
      url: "https://z.example.com",
      firstSeconds: 0,
      lastSeconds: 0,
      frames: [0],
      rowTexts: ["https://z.example.com"],
    },
    {
      id: 2,
      url: "https://example.com/docs",
      firstSeconds: 0.5,
      lastSeconds: 3,
      frames: [15, 90],
      rowTexts: [first, second],
    },
  ]);
});

test("does not turn email addresses, filenames, or dotted code into URL candidates", () => {
  expect(
    collectUrlCandidates([
      sample(0, [
        "first.last@example.com",
        "person@www.example.com",
        "user.com@example.net",
        "README.md package.json tsconfig.json src/file.ts index.html",
        "this.app.listen self.dev.settings",
        "/work/example.com/file.txt",
        "ordinary text without URLs",
      ]),
    ]),
  ).toEqual([]);
});

test("keeps URLs containing email query values without separately listing the email", () => {
  const url = "https://example.com/invite?email=test@example.org";
  expect(
    collectUrlCandidates([sample(0, [url])]).map(({ url }) => url),
  ).toEqual([url]);
});

test("stable IDs do not depend on sample or row ordering", () => {
  const first = sample(60, ["https://z.example.com", "https://a.example.com"]);
  const second = sample(0, ["https://early.example.com"]);
  const one = collectUrlCandidates([first, second]);
  const two = collectUrlCandidates([
    second,
    { ...first, rows: [...first.rows].reverse() },
  ]);
  expect(one).toEqual(two);
});

test("maps only selected candidate IDs to exact original OCR row strings", () => {
  const hide = "Private https://example.com/private";
  const keep = "Public https://example.com/public";
  const candidates = collectUrlCandidates([sample(0, [hide, keep])]);
  const selected = candidates.find(({ url }) => url.endsWith("/private"));
  expect(selected).toBeDefined();
  if (!selected) throw new Error("Expected private URL candidate");
  expect(selectedUrlRows(candidates, [selected.id])).toEqual(new Set([hide]));
  expect(selectedUrlRows(candidates, [])).toEqual(new Set());
  expect(selectedUrlRows([], [])).toEqual(new Set());
});

test.each([0, -1, 1.5, 2, Number.NaN])(
  "rejects unknown or invalid selection %s",
  (id) => {
    const candidates = collectUrlCandidates([
      sample(0, ["https://example.com"]),
    ]);
    expect(() => selectedUrlRows(candidates, [id])).toThrow("URL selection");
  },
);
