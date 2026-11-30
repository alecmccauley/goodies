import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { runOcrProcess } from "./ocr-process.js";

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((dir) => rm(dir, { recursive: true })),
  );
});

async function resultPath() {
  const dir = await mkdtemp(join(tmpdir(), "ocr-process-test-"));
  directories.push(dir);
  return join(dir, "results.jsonl");
}

const first = `
  const fs = require('node:fs');
  const path = process.argv[1];
  fs.writeFileSync(path, JSON.stringify({frame: 15, rows: []}) + '\\n', {mode: 0o600});
  console.log(JSON.stringify({stage: 'ocr', completed: 1, total: 2, frame: 15, videoSeconds: 0.5, elapsedSeconds: 0.1}));
`;

test("reports progress while the child runs and consumes persisted frame results", async () => {
  const path = await resultPath();
  const script = `${first}
    setTimeout(() => {
      fs.appendFileSync(path, JSON.stringify({frame: 30, rows: []}) + '\\n');
      console.log(JSON.stringify({stage: 'ocr', completed: 2, total: 2, frame: 30, videoSeconds: 1, elapsedSeconds: 0.2}));
    }, 100);
  `;
  const progress: number[] = [];
  let firstCheckpoint: Promise<string> | undefined;
  const result = await runOcrProcess(
    process.execPath,
    ["-e", script, path],
    path,
    [15, 30],
    (event) => {
      progress.push(event.completed);
      if (event.completed === 1) firstCheckpoint = readFile(path, "utf8");
    },
  );
  expect(progress).toEqual([1, 2]);
  expect((await firstCheckpoint)?.trim().split("\n")).toHaveLength(1);
  expect(result).toEqual([
    { frame: 15, rows: [] },
    { frame: 30, rows: [] },
  ]);
});

test("keeps completed frames when the child fails", async () => {
  const path = await resultPath();
  await expect(
    runOcrProcess(
      process.execPath,
      ["-e", `${first} process.exitCode = 7;`, path],
      path,
      [15, 30],
    ),
  ).rejects.toThrow("code 7");
  expect(JSON.parse((await readFile(path, "utf8")).trim())).toEqual({
    frame: 15,
    rows: [],
  });
});

test("rejects an incomplete scan even if the child exits successfully", async () => {
  const path = await resultPath();
  await expect(
    runOcrProcess(process.execPath, ["-e", first, path], path, [15, 30]),
  ).rejects.toThrow("Invalid OCR response");
});

test("never forwards malformed stdout as progress", async () => {
  const path = await resultPath();
  await expect(
    runOcrProcess(
      process.execPath,
      ["-e", "console.log('unexpected OCR text')"],
      path,
      [],
    ),
  ).rejects.toThrow("Invalid OCR progress");
});
